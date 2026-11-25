---------------------------- MODULE PatchReplay ----------------------------
(***************************************************************************
 * Formal TLA+ model of Todo Patch Sync & Replay Equivalence (M8-3, ADR-0026)
 *
 * Models:
 *   - Store state across two Profiles ("A", "B") with Tasks, Dependencies,
 *     Series recurrence definitions, internal generation, public_generation,
 *     and op_log (committed + rejected entries, atomic TaskMovedOut/In pairs,
 *     and generation barriers: DatabaseRestored, TaskPurged,
 *     TaskHistoryRedacted[original_kind = "TaskPurged"]).
 *   - Server Patch feed: Bootstrap (readProfileFacts -> deriveProfile),
 *     TailBatch (scanCommitted + generation/barrier fence + transferCuts +
 *     advanceProfile + ruleEditTasks fast-path + buildPatch), and
 *     ViewClockRollover (buildRollover).
 *   - Client stream/store: Bootstrap/Patch/Reset application, cursor
 *     predecessor mismatch (Gap) detection, and replay_expired Reset recovery.
 *
 * Proven invariants:
 *   - TypeOK
 *   - ReplayEqualsFullRead
 *   - GenerationBarrierForcesReset
 *   - MoveCutConsistency
 *
 * Sensitivity fault injections (FAULT_MODE # "none"):
 *   - "skip_barrier": skips internal generation & TaskPurged/redacted-purge barriers
 *   - "skip_gap": applies Patch without checking predecessor cursor match
 *   - "stale_derived": omits graph/catalog recomputation on non-rule-edit Patch
 *   - "apply_rejected": applies outcome = "rejected" op_log rows onto stream
 *   - "split_move": ignores transferCuts on TaskMovedOut (emits depSeq cut)
 ***************************************************************************)

EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  PROFILES,         \* e.g. {"A", "B"}
  SUB_PROFILE,      \* e.g. "A" or "B"
  TASKS,            \* e.g. {"t1", "t2"}
  SERIES,           \* e.g. {"s1"}
  DAYS,             \* e.g. {1, 2}
  MAX_SEQ,          \* Maximum op_log length
  MAX_WRITES,       \* Maximum total store mutations per trace
  MAX_GEN,          \* Maximum internal generation
  PAGE_SIZE,        \* scanCommitted page size (1 or 2)
  GAP_BUDGET,       \* Max dropped patch frames per trace
  RECONNECT_BUDGET, \* Max replay_expired reconnect resets per trace
  REJECT_BUDGET,    \* Max rejected op_log writes per trace
  INIT_MODE,        \* "empty" | "move_dep" | "barrier"
  ENABLE_ROLLOVER,  \* TRUE to enable AdvanceEnvDay (day 1 -> 2)
  ENABLE_PURGE_RESTORE, \* TRUE to enable StorePurgeTask & StoreRestoreDatabase
  FAULT_MODE        \* "none" | "skip_barrier" | "skip_gap" | "stale_derived" | "apply_rejected" | "split_move"

VARIABLES
  \* Store projection & log state
  storeTasks,
  storeDeps,
  storeSeries,
  storeGen,
  storePubGen,
  purgedTasks,
  opLog,
  envDay,
  writesLeft,
  \* Oracle cut history & ghost tracking
  cutHistory,
  movePairs,
  purgeBarriers,
  restoreBarriers,
  \* Server Patch stream state
  streamActive,
  streamFacts,
  streamGen,
  streamPubGen,
  streamThrough,
  streamAfter,
  streamDay,
  streamBootGen,
  streamBootSeq,
  \* Wire & client store state
  wireQueue,
  clientSynced,
  clientGen,
  clientPubGen,
  clientThrough,
  clientDay,
  clientCursor,
  clientProj,
  clientBootGen,
  clientBootSeq,
  \* Fault/reconnect/rejection budgets
  gapBudget,
  reconnectBudget,
  rejectBudget

vars == <<
  storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
  opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
  streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
  streamAfter, streamDay, streamBootGen, streamBootSeq,
  wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
  clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
  gapBudget, reconnectBudget, rejectBudget
>>

-----------------------------------------------------------------------------
\* Helpers & Canonical Domain Records
-----------------------------------------------------------------------------

Min(a, b) == IF a <= b THEN a ELSE b

MinSet(S) == CHOOSE x \in S : \A y \in S : x <= y

TaskIdSet == TASKS
ProfileOrNone == PROFILES \cup {"NONE"}
SeriesOrNone == SERIES \cup {"none"}
MaxVersion == MAX_SEQ + 4

NullTask == [
  present |-> FALSE,
  profile |-> "NONE",
  status  |-> "open",
  deleted |-> FALSE,
  due     |-> 0,
  energy  |-> 1,
  version |-> 0,
  series  |-> "none"
]

NullGraphRow == [
  present            |-> FALSE,
  ready              |-> FALSE,
  blocked            |-> FALSE,
  open_blocker_count |-> 0,
  remaining_energy   |-> 0
]

EmptySeriesMap == [ s \in SERIES |-> 0 ]

EmptyFacts == [
  tasks  |-> [ t \in TASKS |-> NullTask ],
  deps   |-> {},
  series |-> EmptySeriesMap
]

EmptyCounts == [
  all     |-> 0,
  today   |-> 0,
  overdue |-> 0,
  inbox   |-> 0
]

EmptyPlanning == [
  overdue  |-> {},
  dueToday |-> {},
  inbox    |-> {}
]

EmptyProjection == [
  tasks    |-> [ t \in TASKS |-> NullTask ],
  deps     |-> {},
  series   |-> EmptySeriesMap,
  graph    |-> [ t \in TASKS |-> NullGraphRow ],
  counts   |-> EmptyCounts,
  planning |-> EmptyPlanning
]

ZeroCursor == <<0, 0, 1>>

TaskRecords == [
  present : BOOLEAN,
  profile : ProfileOrNone,
  status  : {"open", "done"},
  deleted : BOOLEAN,
  due     : {0, 1},
  energy  : {1},
  version : 0..MaxVersion,
  series  : SeriesOrNone
]

GraphRowRecords == [
  present            : BOOLEAN,
  ready              : BOOLEAN,
  blocked            : BOOLEAN,
  open_blocker_count : 0..Cardinality(TASKS),
  remaining_energy   : 0..Cardinality(TASKS)
]

FactRecords == [
  tasks  : [ TASKS -> TaskRecords ],
  deps   : SUBSET (TASKS \X TASKS),
  series : [ SERIES -> 0..2 ]
]

ProjectionRecords == [
  tasks    : [ TASKS -> TaskRecords ],
  deps     : SUBSET (TASKS \X TASKS),
  series   : [ SERIES -> 0..2 ],
  graph    : [ TASKS -> GraphRowRecords ],
  counts   : [ all : 0..Cardinality(TASKS), today : 0..Cardinality(TASKS),
               overdue : 0..Cardinality(TASKS), inbox : 0..Cardinality(TASKS) ],
  planning : [ overdue : SUBSET TASKS, dueToday : SUBSET TASKS, inbox : SUBSET TASKS ]
]

OpKinds == {
  "TaskCreated",
  "TaskCompleted",
  "TaskEdited",
  "TaskDeleted",
  "DependencyAdded",
  "TaskMovedOut",
  "TaskMovedIn",
  "TaskPurged",
  "TaskHistoryRedactedPurge",
  "DatabaseRestored"
}

OpEntries == [
  seq           : 1..MAX_SEQ,
  outcome       : {"committed", "rejected"},
  profile       : ProfileOrNone,
  kind          : OpKinds,
  task          : TASKS \cup {"NONE"},
  taskAfter     : TaskRecords,
  depsRemoved   : SUBSET (TASKS \X TASKS),
  depEdge       : (TASKS \X TASKS) \cup {<<"NONE", "NONE">>},
  neighborBumps : SUBSET TASKS,
  seriesId      : SeriesOrNone,
  seriesRule    : 0..2,
  moveId        : 0..MAX_SEQ,
  originalKind  : {"NONE", "TaskPurged"}
]

MakeOp(seq, outcome, profile, kind, task, taskAfter, depsRemoved, depEdge, neighborBumps, seriesId, seriesRule, moveId, originalKind) == [
  seq           |-> seq,
  outcome       |-> outcome,
  profile       |-> profile,
  kind          |-> kind,
  task          |-> task,
  taskAfter     |-> taskAfter,
  depsRemoved   |-> depsRemoved,
  depEdge       |-> depEdge,
  neighborBumps |-> neighborBumps,
  seriesId      |-> seriesId,
  seriesRule    |-> seriesRule,
  moveId        |-> moveId,
  originalKind  |-> originalKind
]

SnapshotAt(tasksMap, depsSet, seriesMap, pubGen) == [
  tasks  |-> tasksMap,
  deps   |-> depsSet,
  series |-> seriesMap,
  pubGen |-> pubGen
]

-----------------------------------------------------------------------------
\* Pure Projection & Derivation DAG (packages/store/src/feed/cut.ts & packages/sync/src/projection/*)
-----------------------------------------------------------------------------

\* readProfileTasks + readDependencies + readLiveSeries for one profile
ReadProfileFacts(snap, prof) == [
  tasks  |-> [ t \in TASKS |->
               IF snap.tasks[t].present /\ snap.tasks[t].profile = prof
               THEN snap.tasks[t]
               ELSE NullTask ],
  deps   |-> { e \in snap.deps :
               snap.tasks[e[1]].present /\ snap.tasks[e[1]].profile = prof /\
               snap.tasks[e[2]].present /\ snap.tasks[e[2]].profile = prof },
  series |-> snap.series[prof]
]

\* TaskGraph.proposed filters out deleted Tasks and edges incident to hidden Tasks
VisibleTasks(facts) == [
  t \in TASKS |->
    IF facts.tasks[t].present /\ ~facts.tasks[t].deleted
    THEN facts.tasks[t]
    ELSE NullTask
]

VisibleDeps(visTasks, deps) ==
  { e \in deps : visTasks[e[1]].present /\ visTasks[e[2]].present }

\* visibleSeries: emits rule s iff rule # 0 and >= 1 visible Task links to s
VisibleSeries(visTasks, seriesMap) == [
  s \in SERIES |->
    IF seriesMap[s] # 0 /\ (\E t \in TASKS : visTasks[t].present /\ visTasks[t].series = s)
    THEN seriesMap[s]
    ELSE 0
]

\* Transitive open upstream tasks (queries.ts: remainingTasks)
RECURSIVE OpenUpstream(_, _, _)
OpenUpstream(frontier, visTasks, visDeps) ==
  LET next == frontier \cup {
        e[2] : e \in { ed \in visDeps : ed[1] \in frontier /\ visTasks[ed[2]].status = "open" }
      }
  IN IF next = frontier THEN frontier ELSE OpenUpstream(next, visTasks, visDeps)

\* deriveGraphRows + dependencyState + remainingEnergy
DeriveGraph(visTasks, visDeps) == [
  t \in TASKS |->
    IF ~visTasks[t].present
    THEN NullGraphRow
    ELSE IF visTasks[t].status # "open"
    THEN [
      present            |-> TRUE,
      ready              |-> FALSE,
      blocked            |-> FALSE,
      open_blocker_count |-> Cardinality({
        e[2] : e \in { ed \in visDeps : ed[1] = t /\ visTasks[ed[2]].status = "open" }
      }),
      remaining_energy   |-> 0
    ]
    ELSE
      LET openDirect == { e[2] : e \in { ed \in visDeps : ed[1] = t /\ visTasks[ed[2]].status = "open" } }
          isBlocked  == openDirect # {}
          remSet     == OpenUpstream({t}, visTasks, visDeps)
      IN [
        present            |-> TRUE,
        ready              |-> ~isBlocked,
        blocked            |-> isBlocked,
        open_blocker_count |-> Cardinality(openDirect),
        remaining_energy   |-> Cardinality(remSet)
      ]
]

\* planningMembership (planning.ts) & deriveCatalog (catalog.ts) & derivePlanningView (planning-view.ts)
DeriveCatalog(visTasks, day) ==
  LET openTasks == { t \in TASKS : visTasks[t].present /\ visTasks[t].status = "open" }
      overdueSet == { t \in openTasks : visTasks[t].due = 1 /\ day = 2 }
      dueTodaySet == { t \in openTasks : visTasks[t].due = 1 /\ day = 1 }
      inboxSet == { t \in openTasks : visTasks[t].due = 0 }
  IN [
    counts |-> [
      all     |-> Cardinality(openTasks),
      today   |-> Cardinality(overdueSet) + Cardinality(dueTodaySet),
      overdue |-> Cardinality(overdueSet),
      inbox   |-> Cardinality(inboxSet)
    ],
    planning |-> [
      overdue  |-> overdueSet,
      dueToday |-> dueTodaySet,
      inbox    |-> inboxSet
    ]
  ]

\* deriveProfile (derive.ts)
DeriveProfile(facts, day) ==
  LET visT == VisibleTasks(facts)
      visD == VisibleDeps(visT, facts.deps)
      cat  == DeriveCatalog(visT, day)
  IN [
    tasks    |-> visT,
    deps     |-> visD,
    series   |-> VisibleSeries(visT, facts.series),
    graph    |-> DeriveGraph(visT, visD),
    counts   |-> cat.counts,
    planning |-> cat.planning
  ]

-----------------------------------------------------------------------------
\* Replay & Patch Construction (packages/sync/src/replay/* & packages/sync/src/patch/*)
-----------------------------------------------------------------------------

IsBarrier(entry) ==
  entry.outcome = "committed" /\ (
    entry.kind = "DatabaseRestored" \/
    entry.kind = "TaskPurged" \/
    (entry.kind = "TaskHistoryRedactedPurge" /\ entry.originalKind = "TaskPurged")
  )

\* Last committed seq in opLog (readFeedPosition: committed)
CommittedSeqs == { i \in 1..Len(opLog) : opLog[i].outcome = "committed" }
LastCommittedSeq == IF CommittedSeqs = {} THEN 0 ELSE CHOOSE k \in CommittedSeqs : \A j \in CommittedSeqs : k >= j

\* Acyclic dependency check on storeDeps (used before adding <<d, b>>)
RECURSIVE ReachableDown(_, _)
ReachableDown(frontier, edges) ==
  LET next == frontier \cup { e[1] : e \in { ed \in edges : ed[2] \in frontier } }
  IN IF next = frontier THEN frontier ELSE ReachableDown(next, edges)

\* replaySeries (packages/sync/src/replay/series.ts)
ReplaySeries(curSeries, entry) ==
  IF entry.kind \in {"TaskCreated", "TaskEdited"} /\ entry.seriesId # "none"
  THEN [ curSeries EXCEPT ![entry.seriesId] = entry.seriesRule ]
  ELSE curSeries

\* applyFacts (packages/sync/src/replay/replay.ts)
ApplyFacts(facts, entry) ==
  IF entry.kind \in {"TaskCreated", "TaskMovedIn", "TaskCompleted", "TaskEdited"} THEN
    LET t == entry.task
    IN [
      tasks  |-> [ facts.tasks EXCEPT ![t] = entry.taskAfter ],
      deps   |-> facts.deps,
      series |-> ReplaySeries(facts.series, entry)
    ]
  ELSE IF entry.kind = "TaskDeleted" THEN
    LET t == entry.task
        remainingDeps == facts.deps \ entry.depsRemoved
        updatedTasks == [
          id \in TASKS |->
            IF id = t THEN entry.taskAfter
            ELSE IF id \in entry.neighborBumps /\ facts.tasks[id].present
            THEN [ facts.tasks[id] EXCEPT !.version = @ + 1 ]
            ELSE facts.tasks[id]
        ]
    IN [
      tasks  |-> updatedTasks,
      deps   |-> remainingDeps,
      series |-> facts.series
    ]
  ELSE IF entry.kind = "TaskMovedOut" THEN
    LET t == entry.task
        remainingDeps == facts.deps \ entry.depsRemoved
        updatedTasks == [
          id \in TASKS |->
            IF id = t THEN NullTask
            ELSE IF id \in entry.neighborBumps /\ facts.tasks[id].present
            THEN [ facts.tasks[id] EXCEPT !.version = @ + 1 ]
            ELSE facts.tasks[id]
        ]
    IN [
      tasks  |-> updatedTasks,
      deps   |-> remainingDeps,
      series |-> facts.series
    ]
  ELSE IF entry.kind = "DependencyAdded" THEN
    LET d == entry.depEdge[1]
    IN [
      tasks  |-> [ facts.tasks EXCEPT ![d].version = @ + 1 ],
      deps   |-> facts.deps \cup {entry.depEdge},
      series |-> facts.series
    ]
  ELSE
    facts

\* ruleEditTasks (packages/sync/src/patch/rule-edit.ts)
RuleEditEligible(entry, priorFacts, nextFacts) ==
  /\ entry.outcome = "committed"
  /\ entry.kind = "TaskEdited"
  /\ entry.seriesId # "none"
  /\ priorFacts.series[entry.seriesId] # 0
  /\ nextFacts.series[entry.seriesId] # 0
  /\ priorFacts.series[entry.seriesId] # nextFacts.series[entry.seriesId]
  /\ LET t == entry.task
         b == priorFacts.tasks[t]
         a == nextFacts.tasks[t]
     IN /\ b.present /\ ~b.deleted
        /\ a.present /\ ~a.deleted
        /\ [ b EXCEPT !.version = a.version ] = a
        /\ priorFacts.deps = nextFacts.deps

\* BuildPatch (packages/sync/src/patch/build.ts)
BuildPatchDelta(beforeProj, afterProj) ==
  LET catChanged == (beforeProj.counts # afterProj.counts \/ beforeProj.planning # afterProj.planning)
  IN [
    tasksUpsert  |-> [ t \in TASKS |->
                         IF afterProj.tasks[t].present /\ afterProj.tasks[t] # beforeProj.tasks[t]
                         THEN afterProj.tasks[t]
                         ELSE NullTask ],
    tasksRemove  |-> { t \in TASKS : beforeProj.tasks[t].present /\ ~afterProj.tasks[t].present },
    depsAdd      |-> afterProj.deps \ beforeProj.deps,
    depsRemove   |-> beforeProj.deps \ afterProj.deps,
    graphUpsert  |-> [ t \in TASKS |->
                         IF afterProj.graph[t].present /\ afterProj.graph[t] # beforeProj.graph[t]
                         THEN afterProj.graph[t]
                         ELSE NullGraphRow ],
    graphRemove  |-> { t \in TASKS : beforeProj.graph[t].present /\ ~afterProj.graph[t].present },
    seriesUpsert |-> [ s \in SERIES |->
                         IF afterProj.series[s] # 0 /\ afterProj.series[s] # beforeProj.series[s]
                         THEN afterProj.series[s]
                         ELSE 0 ],
    seriesRemove |-> { s \in SERIES : beforeProj.series[s] # 0 /\ afterProj.series[s] = 0 },
    hasCatalog   |-> catChanged,
    counts       |-> IF catChanged THEN afterProj.counts ELSE EmptyCounts,
    planning     |-> IF catChanged THEN afterProj.planning ELSE EmptyPlanning
  ]

\* applyPatch (packages/client-core/src/profile-store.ts)
ApplyPatchDelta(proj, delta) == [
  tasks |-> [ t \in TASKS |->
                IF t \in delta.tasksRemove THEN NullTask
                ELSE IF delta.tasksUpsert[t].present THEN delta.tasksUpsert[t]
                ELSE proj.tasks[t] ],
  deps  |-> (proj.deps \ delta.depsRemove) \cup delta.depsAdd,
  series |-> [ s \in SERIES |->
                 IF s \in delta.seriesRemove THEN 0
                 ELSE IF delta.seriesUpsert[s] # 0 THEN delta.seriesUpsert[s]
                 ELSE proj.series[s] ],
  graph |-> [ t \in TASKS |->
                IF t \in delta.graphRemove THEN NullGraphRow
                ELSE IF delta.graphUpsert[t].present THEN delta.graphUpsert[t]
                ELSE proj.graph[t] ],
  counts   |-> IF delta.hasCatalog THEN delta.counts ELSE proj.counts,
  planning |-> IF delta.hasCatalog THEN delta.planning ELSE proj.planning
]

-----------------------------------------------------------------------------
\* Initialization
-----------------------------------------------------------------------------

SeededTasks == [
  t \in TASKS |->
    [
      present |-> TRUE,
      profile |-> "A",
      status  |-> "open",
      deleted |-> FALSE,
      due     |-> 0,
      energy  |-> 1,
      version |-> 1,
      series  |-> "none"
    ]
]

SeededDeps ==
  IF "t1" \in TASKS /\ "t2" \in TASKS THEN {<<"t2", "t1">>} ELSE {}

BarrierInitTasks == [
  t \in TASKS |->
    IF t = "t1" THEN
      [
        present |-> TRUE,
        profile |-> "A",
        status  |-> "open",
        deleted |-> TRUE,
        due     |-> 0,
        energy  |-> 1,
        version |-> 2,
        series  |-> "s1"
      ]
    ELSE
      NullTask
]

BarrierInitSeries == [
  p \in PROFILES |->
    IF p = "A" THEN [ s \in SERIES |-> IF s = "s1" THEN 1 ELSE 0 ]
    ELSE EmptySeriesMap
]

InitTasks ==
  IF INIT_MODE = "move_dep" THEN SeededTasks
  ELSE IF INIT_MODE = "barrier" THEN BarrierInitTasks
  ELSE [ t \in TASKS |-> NullTask ]

InitDeps ==
  IF INIT_MODE = "move_dep" THEN SeededDeps ELSE {}

InitSeries ==
  IF INIT_MODE = "barrier" THEN BarrierInitSeries
  ELSE [ p \in PROFILES |-> EmptySeriesMap ]

Init ==
  /\ storeTasks = InitTasks
  /\ storeDeps = InitDeps
  /\ storeSeries = InitSeries
  /\ storeGen = 1
  /\ storePubGen = 1
  /\ purgedTasks = {}
  /\ opLog = <<>>
  /\ envDay = 1
  /\ writesLeft = MAX_WRITES
  /\ cutHistory = (<<1, 0>> :> SnapshotAt(InitTasks, InitDeps, InitSeries, 1))
  /\ movePairs = {}
  /\ purgeBarriers = {}
  /\ restoreBarriers = {}
  /\ streamActive = FALSE
  /\ streamFacts = EmptyFacts
  /\ streamGen = 1
  /\ streamPubGen = 1
  /\ streamThrough = 0
  /\ streamAfter = 0
  /\ streamDay = 1
  /\ streamBootGen = 1
  /\ streamBootSeq = 0
  /\ wireQueue = <<>>
  /\ clientSynced = FALSE
  /\ clientGen = 1
  /\ clientPubGen = 1
  /\ clientThrough = 0
  /\ clientDay = 1
  /\ clientCursor = ZeroCursor
  /\ clientProj = EmptyProjection
  /\ clientBootGen = 1
  /\ clientBootSeq = 0
  /\ gapBudget = GAP_BUDGET
  /\ reconnectBudget = RECONNECT_BUDGET
  /\ rejectBudget = REJECT_BUDGET

-----------------------------------------------------------------------------
\* Store Write Actions (packages/store/src/append/* & sqlite/replace-content.ts)
-----------------------------------------------------------------------------

UnchangedStreamAndClient ==
  /\ UNCHANGED << envDay, movePairs, purgeBarriers, restoreBarriers,
                  streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                  streamAfter, streamDay, streamBootGen, streamBootSeq,
                  wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
                  clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                  gapBudget, reconnectBudget >>

\* Create a Task (optionally due=1 and/or linking to series "s1")
StoreCreateTask(p, t, due, linkSeries) ==
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ ~storeTasks[t].present
  /\ t \notin purgedTasks
  /\ (t = "t1" \/ storeTasks["t1"].present \/ "t1" \in purgedTasks)
  /\ (due = 0 \/ t = "t1")
  /\ (IF linkSeries = "none" \/ t = "t1" THEN TRUE ELSE storeSeries[p][linkSeries] # 0)
  /\ LET seq == Len(opLog) + 1
         newRule == IF linkSeries = "none" THEN 0
                    ELSE IF storeSeries[p][linkSeries] = 0 THEN 1
                    ELSE storeSeries[p][linkSeries]
         newTask == [
           present |-> TRUE,
           profile |-> p,
           status  |-> "open",
           deleted |-> FALSE,
           due     |-> due,
           energy  |-> 1,
           version |-> 1,
           series  |-> linkSeries
         ]
         nextTasks == [ storeTasks EXCEPT ![t] = newTask ]
         nextSeries == IF linkSeries = "none" THEN storeSeries
                       ELSE [ storeSeries EXCEPT ![p][linkSeries] = newRule ]
         entry == MakeOp(seq, "committed", p, "TaskCreated", t, newTask,
                         {}, <<"NONE", "NONE">>, {}, linkSeries, newRule, 0, "NONE")
     IN /\ storeTasks' = nextTasks
        /\ storeSeries' = nextSeries
        /\ opLog' = Append(opLog, entry)
        /\ writesLeft' = writesLeft - 1
        /\ cutHistory' = (<<storeGen, seq>> :> SnapshotAt(nextTasks, storeDeps, nextSeries, storePubGen)) @@ cutHistory
        /\ UNCHANGED << storeDeps, storeGen, storePubGen, purgedTasks, rejectBudget >>
        /\ UnchangedStreamAndClient

\* Complete an open non-deleted Task
StoreCompleteTask(t) ==
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ storeTasks[t].present
  /\ ~storeTasks[t].deleted
  /\ storeTasks[t].status = "open"
  /\ LET seq == Len(opLog) + 1
         old == storeTasks[t]
         newTask == [ old EXCEPT !.status = "done", !.version = @ + 1 ]
         nextTasks == [ storeTasks EXCEPT ![t] = newTask ]
         entry == MakeOp(seq, "committed", old.profile, "TaskCompleted", t, newTask,
                         {}, <<"NONE", "NONE">>, {}, "none", 0, 0, "NONE")
     IN /\ storeTasks' = nextTasks
        /\ opLog' = Append(opLog, entry)
        /\ writesLeft' = writesLeft - 1
        /\ cutHistory' = (<<storeGen, seq>> :> SnapshotAt(nextTasks, storeDeps, storeSeries, storePubGen)) @@ cutHistory
        /\ UNCHANGED << storeDeps, storeSeries, storeGen, storePubGen, purgedTasks, rejectBudget >>
        /\ UnchangedStreamAndClient

\* Regular edit toggling due date (exercises full deriveProfile Patch)
StoreEditTaskDue(t) ==
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ storeTasks[t].present
  /\ ~storeTasks[t].deleted
  /\ LET seq == Len(opLog) + 1
         old == storeTasks[t]
         newDue == IF old.due = 0 THEN 1 ELSE 0
         newTask == [ old EXCEPT !.due = newDue, !.version = @ + 1 ]
         nextTasks == [ storeTasks EXCEPT ![t] = newTask ]
         entry == MakeOp(seq, "committed", old.profile, "TaskEdited", t, newTask,
                         {}, <<"NONE", "NONE">>, {}, "none", 0, 0, "NONE")
     IN /\ storeTasks' = nextTasks
        /\ opLog' = Append(opLog, entry)
        /\ writesLeft' = writesLeft - 1
        /\ cutHistory' = (<<storeGen, seq>> :> SnapshotAt(nextTasks, storeDeps, storeSeries, storePubGen)) @@ cutHistory
        /\ UNCHANGED << storeDeps, storeSeries, storeGen, storePubGen, purgedTasks, rejectBudget >>
        /\ UnchangedStreamAndClient

\* Rule-only edit on a Series-linked Task (exercises ruleEditTasks narrow fast-path!)
StoreEditSeriesRule(t) ==
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ storeTasks[t].present
  /\ ~storeTasks[t].deleted
  /\ storeTasks[t].series # "none"
  /\ LET seq == Len(opLog) + 1
         old == storeTasks[t]
         s == old.series
         p == old.profile
         curRule == storeSeries[p][s]
         newRule == IF curRule = 1 THEN 2 ELSE 1
         newTask == [ old EXCEPT !.version = @ + 1 ]
         nextTasks == [ storeTasks EXCEPT ![t] = newTask ]
         nextSeries == [ storeSeries EXCEPT ![p][s] = newRule ]
         entry == MakeOp(seq, "committed", p, "TaskEdited", t, newTask,
                         {}, <<"NONE", "NONE">>, {}, s, newRule, 0, "NONE")
     IN /\ curRule # 0
        /\ storeTasks' = nextTasks
        /\ storeSeries' = nextSeries
        /\ opLog' = Append(opLog, entry)
        /\ writesLeft' = writesLeft - 1
        /\ cutHistory' = (<<storeGen, seq>> :> SnapshotAt(nextTasks, storeDeps, nextSeries, storePubGen)) @@ cutHistory
        /\ UNCHANGED << storeDeps, storeGen, storePubGen, purgedTasks, rejectBudget >>
        /\ UnchangedStreamAndClient

\* Soft-delete a Task (incident deps removed; ONLY dependent neighbors bump version!)
StoreDeleteTask(t) ==
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ storeTasks[t].present
  /\ ~storeTasks[t].deleted
  /\ LET seq == Len(opLog) + 1
         old == storeTasks[t]
         incEdges == { e \in storeDeps : e[1] = t \/ e[2] = t }
         depNeighbors == { e[1] : e \in { ed \in incEdges : ed[2] = t } }
         nextDeps == storeDeps \ incEdges
         newTask == [ old EXCEPT !.deleted = TRUE, !.version = @ + 1 ]
         nextTasks == [
           id \in TASKS |->
             IF id = t THEN newTask
             ELSE IF id \in depNeighbors /\ storeTasks[id].present
             THEN [ storeTasks[id] EXCEPT !.version = @ + 1 ]
             ELSE storeTasks[id]
         ]
         entry == MakeOp(seq, "committed", old.profile, "TaskDeleted", t, newTask,
                         incEdges, <<"NONE", "NONE">>, depNeighbors, "none", 0, 0, "NONE")
     IN /\ storeTasks' = nextTasks
        /\ storeDeps' = nextDeps
        /\ opLog' = Append(opLog, entry)
        /\ writesLeft' = writesLeft - 1
        /\ cutHistory' = (<<storeGen, seq>> :> SnapshotAt(nextTasks, nextDeps, storeSeries, storePubGen)) @@ cutHistory
        /\ UNCHANGED << storeSeries, storeGen, storePubGen, purgedTasks, rejectBudget >>
        /\ UnchangedStreamAndClient

\* Add Dependency <<d, b>> within same Profile (acyclic; bumps dependent d.version)
StoreAddDependency(d, b) ==
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ d # b
  /\ storeTasks[d].present /\ ~storeTasks[d].deleted
  /\ storeTasks[b].present /\ ~storeTasks[b].deleted
  /\ storeTasks[d].profile = storeTasks[b].profile
  /\ <<d, b>> \notin storeDeps
  /\ b \notin ReachableDown({d}, storeDeps)
  /\ LET seq == Len(opLog) + 1
         p == storeTasks[d].profile
         nextDeps == storeDeps \cup {<<d, b>>}
         newDepTask == [ storeTasks[d] EXCEPT !.version = @ + 1 ]
         nextTasks == [ storeTasks EXCEPT ![d] = newDepTask ]
         entry == MakeOp(seq, "committed", p, "DependencyAdded", d, newDepTask,
                         {}, <<d, b>>, {}, "none", 0, 0, "NONE")
     IN /\ storeTasks' = nextTasks
        /\ storeDeps' = nextDeps
        /\ opLog' = Append(opLog, entry)
        /\ writesLeft' = writesLeft - 1
        /\ cutHistory' = (<<storeGen, seq>> :> SnapshotAt(nextTasks, nextDeps, storeSeries, storePubGen)) @@ cutHistory
        /\ UNCHANGED << storeSeries, storeGen, storePubGen, purgedTasks, rejectBudget >>
        /\ UnchangedStreamAndClient

\* Atomic cross-Profile Move (TaskMovedOut at seq, TaskMovedIn at seq+1)
StoreMoveTask(t, dst) ==
  /\ writesLeft > 0
  /\ Len(opLog) + 2 <= MAX_SEQ
  /\ storeTasks[t].present
  /\ ~storeTasks[t].deleted
  /\ storeTasks[t].profile # dst
  /\ LET depSeq == Len(opLog) + 1
         arrSeq == Len(opLog) + 2
         old == storeTasks[t]
         src == old.profile
         incEdges == { e \in storeDeps : e[1] = t \/ e[2] = t }
         depNeighbors == { e[1] : e \in { ed \in incEdges : ed[2] = t } }
         nextDeps == storeDeps \ incEdges
         arrTask == [ old EXCEPT !.profile = dst, !.version = @ + 1, !.series = "none" ]
         nextTasks == [
           id \in TASKS |->
             IF id = t THEN arrTask
             ELSE IF id \in depNeighbors /\ storeTasks[id].present
             THEN [ storeTasks[id] EXCEPT !.version = @ + 1 ]
             ELSE storeTasks[id]
         ]
         depEntry == MakeOp(depSeq, "committed", src, "TaskMovedOut", t, NullTask,
                          incEdges, <<"NONE", "NONE">>, depNeighbors, "none", 0, depSeq, "NONE")
         arrEntry == MakeOp(arrSeq, "committed", dst, "TaskMovedIn", t, arrTask,
                          {}, <<"NONE", "NONE">>, {}, "none", 0, depSeq, "NONE")
     IN /\ storeTasks' = nextTasks
        /\ storeDeps' = nextDeps
        /\ opLog' = Append(Append(opLog, depEntry), arrEntry)
        /\ writesLeft' = writesLeft - 1
        \* Only the atomic arrival cut exists in cutHistory (never <<storeGen, depSeq>>)
        /\ cutHistory' = (<<storeGen, arrSeq>> :> SnapshotAt(nextTasks, nextDeps, storeSeries, storePubGen)) @@ cutHistory
        /\ movePairs' = movePairs \cup {<<storeGen, depSeq, arrSeq, t, src, dst>>}
        /\ UNCHANGED << storeSeries, storeGen, storePubGen, purgedTasks, rejectBudget,
                        envDay, purgeBarriers, restoreBarriers,
                        streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                        streamAfter, streamDay, streamBootGen, streamBootSeq,
                        wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
                        clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                        gapBudget, reconnectBudget >>

\* Rejected write (outcome = "rejected") recorded in op_log without mutating projections
StoreRejectedOp(p) ==
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ rejectBudget > 0
  /\ \E t \in TASKS :
       /\ storeTasks[t].present
       /\ ~storeTasks[t].deleted
       /\ storeTasks[t].profile = p
       /\ storeTasks[t].status = "open"
       /\ LET seq == Len(opLog) + 1
              attemptedTask == [ storeTasks[t] EXCEPT !.status = "done", !.version = @ + 1 ]
              entry == MakeOp(seq, "rejected", p, "TaskCompleted", t, attemptedTask,
                              {}, <<"NONE", "NONE">>, {}, "none", 0, 0, "NONE")
          IN /\ opLog' = Append(opLog, entry)
             /\ writesLeft' = writesLeft - 1
             /\ rejectBudget' = rejectBudget - 1
             /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen,
                             purgedTasks, cutHistory >>
             /\ UnchangedStreamAndClient

\* Purge a soft-deleted Task: bumps storeGen ONLY (storePubGen stays unchanged!)
\* Models both direct TaskPurged and TaskHistoryRedacted(original_kind = "TaskPurged")
StorePurgeTask(t, redactedForm) ==
  /\ ENABLE_PURGE_RESTORE
  /\ writesLeft > 0
  /\ Len(opLog) < MAX_SEQ
  /\ storeGen < MAX_GEN
  /\ storeTasks[t].present
  /\ storeTasks[t].deleted
  /\ LET seq == Len(opLog) + 1
         old == storeTasks[t]
         p == old.profile
         nextGen == storeGen + 1
         nextTasks == [ storeTasks EXCEPT ![t] = NullTask ]
         otherLinks == \E u \in TASKS :
                         u # t /\ nextTasks[u].present /\ nextTasks[u].profile = p /\
                         nextTasks[u].series = old.series
         nextSeries == IF old.series # "none" /\ ~otherLinks
                       THEN [ storeSeries EXCEPT ![p][old.series] = 0 ]
                       ELSE storeSeries
         kind == IF redactedForm THEN "TaskHistoryRedactedPurge" ELSE "TaskPurged"
         origKind == IF redactedForm THEN "TaskPurged" ELSE "NONE"
         entry == MakeOp(seq, "committed", p, kind, t, NullTask,
                         {}, <<"NONE", "NONE">>, {}, "none", 0, 0, origKind)
     IN /\ storeTasks' = nextTasks
        /\ storeSeries' = nextSeries
        /\ storeGen' = nextGen
        /\ purgedTasks' = purgedTasks \cup {t}
        /\ opLog' = Append(opLog, entry)
        /\ writesLeft' = writesLeft - 1
        /\ purgeBarriers' = purgeBarriers \cup {<<storeGen, nextGen, seq>>}
        /\ cutHistory' = (<<nextGen, seq>> :> SnapshotAt(nextTasks, storeDeps, nextSeries, storePubGen)) @@ cutHistory
        /\ UNCHANGED << storeDeps, storePubGen, rejectBudget, envDay, movePairs, restoreBarriers,
                        streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                        streamAfter, streamDay, streamBootGen, streamBootSeq,
                        wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
                        clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                        gapBudget, reconnectBudget >>

\* Restore Database to empty snapshot: bumps BOTH storeGen and storePubGen
StoreRestoreDatabase ==
  /\ ENABLE_PURGE_RESTORE
  /\ writesLeft > 0
  /\ storeGen < MAX_GEN
  /\ (Len(opLog) >= 1 \/ INIT_MODE # "empty")
  /\ LET nextGen == storeGen + 1
         nextPubGen == storePubGen + 1
         emptyT == [ t \in TASKS |-> NullTask ]
         emptyS == [ p \in PROFILES |-> EmptySeriesMap ]
         restoreEntry == MakeOp(1, "committed", "NONE", "DatabaseRestored", "NONE", NullTask,
                                {}, <<"NONE", "NONE">>, {}, "none", 0, 0, "NONE")
     IN /\ storeTasks' = emptyT
        /\ storeDeps' = {}
        /\ storeSeries' = emptyS
        /\ storeGen' = nextGen
        /\ storePubGen' = nextPubGen
        /\ purgedTasks' = {}
        /\ opLog' = <<restoreEntry>>
        /\ writesLeft' = writesLeft - 1
        /\ restoreBarriers' = restoreBarriers \cup {<<storeGen, nextGen, storePubGen, nextPubGen>>}
        /\ cutHistory' = (<<nextGen, 1>> :> SnapshotAt(emptyT, {}, emptyS, nextPubGen)) @@ cutHistory
        /\ UNCHANGED << rejectBudget, envDay, movePairs, purgeBarriers,
                        streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                        streamAfter, streamDay, streamBootGen, streamBootSeq,
                        wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
                        clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                        gapBudget, reconnectBudget >>

-----------------------------------------------------------------------------
\* Environment Clock Rollover
-----------------------------------------------------------------------------

AdvanceEnvDay ==
  /\ ENABLE_ROLLOVER
  /\ envDay = 1
  /\ clientSynced
  /\ wireQueue = <<>>
  /\ envDay' = 2
  /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                  opLog, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                  streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                  streamAfter, streamDay, streamBootGen, streamBootSeq,
                  wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
                  clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                  gapBudget, reconnectBudget, rejectBudget >>

-----------------------------------------------------------------------------
\* Server Patch Stream Actions (apps/server/src/feed/patches.ts & store/feed/*)
-----------------------------------------------------------------------------

\* Bootstrap from fresh readProfileFacts cut
ServerBootstrap ==
  /\ ~clientSynced
  /\ ~streamActive
  /\ wireQueue = <<>>
  /\ LET cutSeq == LastCommittedSeq
         snap == SnapshotAt(storeTasks, storeDeps, storeSeries, storePubGen)
         facts == ReadProfileFacts(snap, SUB_PROFILE)
         proj == DeriveProfile(facts, envDay)
         cur == <<storeGen, cutSeq, envDay>>
         frame == [
           kind    |-> "bootstrap",
           gen     |-> storeGen,
           pubGen  |-> storePubGen,
           through |-> cutSeq,
           day     |-> envDay,
           cursor  |-> cur,
           proj    |-> proj
         ]
     IN /\ streamActive' = TRUE
        /\ streamFacts' = facts
        /\ streamGen' = storeGen
        /\ streamPubGen' = storePubGen
        /\ streamThrough' = cutSeq
        /\ streamAfter' = cutSeq
        /\ streamDay' = envDay
        /\ streamBootGen' = storeGen
        /\ streamBootSeq' = cutSeq
        /\ wireQueue' = <<frame>>
        /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                        opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                        clientSynced, clientGen, clientPubGen, clientThrough,
                        clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                        gapBudget, reconnectBudget, rejectBudget >>

\* View-clock day rollover (patches.ts:161-176 & buildRollover)
ServerViewClockRollover ==
  /\ streamActive
  /\ wireQueue = <<>>
  /\ streamDay < envDay
  /\ streamGen = storeGen
  /\ streamPubGen = storePubGen
  /\ LET pageEnd == Min(streamAfter + PAGE_SIZE, Len(opLog))
         pageSeqs == (streamAfter + 1)..pageEnd
         crossedGen == \E k \in pageSeqs : IsBarrier(opLog[k])
     IN /\ ~crossedGen
        /\ LET beforeProj == DeriveProfile(streamFacts, streamDay)
               afterProj == DeriveProfile(streamFacts, envDay)
               delta == BuildPatchDelta(beforeProj, afterProj)
               predCur == <<streamGen, streamThrough, streamDay>>
               nextCur == <<streamGen, streamThrough, envDay>>
               frame == [
                 kind        |-> "patch",
                 gen         |-> streamGen,
                 pubGen      |-> streamPubGen,
                 through     |-> streamThrough,
                 day         |-> envDay,
                 predecessor |-> predCur,
                 cursor      |-> nextCur,
                 delta       |-> delta
               ]
           IN /\ streamDay' = envDay
              /\ wireQueue' = <<frame>>
              /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                              opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                              streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                              streamAfter, streamBootGen, streamBootSeq,
                              clientSynced, clientGen, clientPubGen, clientThrough,
                              clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                              gapBudget, reconnectBudget, rejectBudget >>

\* Tail batch scan & Patch publication (scan.ts & patches.ts:135-219)
ServerTailBatch ==
  /\ streamActive
  /\ wireQueue = <<>>
  /\ (storeGen # streamGen \/ storePubGen # streamPubGen \/ streamAfter < Len(opLog))
  /\ LET pageEnd == Min(streamAfter + PAGE_SIZE, Len(opLog))
         pageSeqs == (streamAfter + 1)..pageEnd
         crossedGen == \E k \in pageSeqs : IsBarrier(opLog[k])
         genReset ==
           \/ storePubGen # streamPubGen
           \/ (FAULT_MODE # "skip_barrier" /\ (storeGen # streamGen \/ crossedGen))
     IN IF genReset THEN
          LET resetFrame == [ kind |-> "reset", reason |-> "generation_changed" ]
          IN /\ streamActive' = FALSE
             /\ wireQueue' = <<resetFrame>>
             /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                             opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                             streamFacts, streamGen, streamPubGen, streamThrough, streamAfter,
                             streamDay, streamBootGen, streamBootSeq,
                             clientSynced, clientGen, clientPubGen, clientThrough,
                             clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                             gapBudget, reconnectBudget, rejectBudget >>
        ELSE
          \* Defer to ServerViewClockRollover first when day advanced and no barrier triggered
          /\ streamDay = envDay
          /\ LET matchedSeqs == {
                   k \in pageSeqs :
                     /\ opLog[k].profile = SUB_PROFILE
                     /\ opLog[k].kind # "TaskPurged"
                     /\ opLog[k].kind # "DatabaseRestored"
                     /\ (FAULT_MODE = "skip_barrier" \/ opLog[k].kind # "TaskHistoryRedactedPurge")
                     /\ (FAULT_MODE = "apply_rejected" \/ opLog[k].outcome = "committed")
                 }
             IN IF matchedSeqs = {} THEN
                  /\ streamAfter' = pageEnd
                  /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                                  opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                                  streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                                  streamDay, streamBootGen, streamBootSeq,
                                  wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
                                  clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                                  gapBudget, reconnectBudget, rejectBudget >>
                ELSE
                  LET k == MinSet(matchedSeqs)
                      entry == opLog[k]
                  IN IF FAULT_MODE # "skip_barrier" /\ entry.kind = "TaskHistoryRedactedPurge" THEN
                       LET resetFrame == [ kind |-> "reset", reason |-> "generation_changed" ]
                       IN /\ streamActive' = FALSE
                          /\ wireQueue' = <<resetFrame>>
                          /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                                          opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                                          streamFacts, streamGen, streamPubGen, streamThrough, streamAfter,
                                          streamDay, streamBootGen, streamBootSeq,
                                          clientSynced, clientGen, clientPubGen, clientThrough,
                                          clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                                          gapBudget, reconnectBudget, rejectBudget >>
                     ELSE IF entry.kind = "TaskHistoryRedactedPurge" THEN
                       \* In skip_barrier mode, redacted purge row cannot be applied directly; skip it
                       /\ streamAfter' = k
                       /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                                       opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                                       streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                                       streamDay, streamBootGen, streamBootSeq,
                                       wireQueue, clientSynced, clientGen, clientPubGen, clientThrough,
                                       clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                                       gapBudget, reconnectBudget, rejectBudget >>
                     ELSE
                       LET cutSeq ==
                             IF entry.kind = "TaskMovedOut" /\ entry.outcome = "committed" /\ FAULT_MODE # "split_move"
                             THEN k + 1
                             ELSE k
                           nextFacts == ApplyFacts(streamFacts, entry)
                           beforeProj == DeriveProfile(streamFacts, streamDay)
                           fullAfter == DeriveProfile(nextFacts, streamDay)
                           afterProj ==
                             IF RuleEditEligible(entry, streamFacts, nextFacts) THEN
                               [ beforeProj EXCEPT
                                   !.tasks  = VisibleTasks(nextFacts),
                                   !.series = VisibleSeries(VisibleTasks(nextFacts), nextFacts.series) ]
                             ELSE IF FAULT_MODE = "stale_derived" THEN
                               [ beforeProj EXCEPT
                                   !.tasks  = fullAfter.tasks,
                                   !.deps   = fullAfter.deps,
                                   !.series = fullAfter.series ]
                             ELSE
                               fullAfter
                           delta == BuildPatchDelta(beforeProj, afterProj)
                           predCur == <<streamGen, streamThrough, streamDay>>
                           nextCur == <<streamGen, cutSeq, streamDay>>
                           frame == [
                             kind        |-> "patch",
                             gen         |-> streamGen,
                             pubGen      |-> streamPubGen,
                             through     |-> cutSeq,
                             day         |-> streamDay,
                             predecessor |-> predCur,
                             cursor      |-> nextCur,
                             delta       |-> delta
                           ]
                       IN /\ streamFacts' = nextFacts
                          /\ streamThrough' = cutSeq
                          /\ streamAfter' = k
                          /\ wireQueue' = <<frame>>
                          /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                                          opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                                          streamActive, streamGen, streamPubGen, streamDay,
                                          streamBootGen, streamBootSeq,
                                          clientSynced, clientGen, clientPubGen, clientThrough,
                                          clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                                          gapBudget, reconnectBudget, rejectBudget >>

-----------------------------------------------------------------------------
\* Fault Injection & Client Actions (packages/client-core/src/{profile-store, profile-sync})
-----------------------------------------------------------------------------

\* Drop an in-flight Patch frame to force a predecessor mismatch (Gap) on next Patch
DropPatchFrame ==
  /\ wireQueue # <<>>
  /\ wireQueue[1].kind = "patch"
  /\ gapBudget > 0
  /\ wireQueue' = <<>>
  /\ gapBudget' = gapBudget - 1
  /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                  opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                  streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                  streamAfter, streamDay, streamBootGen, streamBootSeq,
                  clientSynced, clientGen, clientPubGen, clientThrough,
                  clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                  reconnectBudget, rejectBudget >>

\* Client reconnects with expired/evicted cursor -> Reset("replay_expired")
ClientReconnectExpired ==
  /\ clientSynced
  /\ streamActive
  /\ wireQueue = <<>>
  /\ (reconnectBudget > 0 \/ clientThrough # streamThrough \/ clientDay # streamDay)
  /\ LET resetFrame == [ kind |-> "reset", reason |-> "replay_expired" ]
     IN /\ streamActive' = FALSE
        /\ wireQueue' = <<resetFrame>>
        /\ reconnectBudget' = IF reconnectBudget > 0 /\ clientThrough = streamThrough /\ clientDay = streamDay
                              THEN reconnectBudget - 1
                              ELSE reconnectBudget
        /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                        opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                        streamFacts, streamGen, streamPubGen, streamThrough, streamAfter,
                        streamDay, streamBootGen, streamBootSeq,
                        clientSynced, clientGen, clientPubGen, clientThrough,
                        clientDay, clientCursor, clientProj, clientBootGen, clientBootSeq,
                        gapBudget, rejectBudget >>

ClientApplyBootstrap ==
  /\ wireQueue # <<>>
  /\ wireQueue[1].kind = "bootstrap"
  /\ LET f == wireQueue[1]
     IN /\ clientSynced' = TRUE
        /\ clientGen' = f.gen
        /\ clientPubGen' = f.pubGen
        /\ clientThrough' = f.through
        /\ clientDay' = f.day
        /\ clientCursor' = f.cursor
        /\ clientProj' = f.proj
        /\ clientBootGen' = f.gen
        /\ clientBootSeq' = f.through
        /\ wireQueue' = <<>>
        /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                        opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                        streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                        streamAfter, streamDay, streamBootGen, streamBootSeq,
                        gapBudget, reconnectBudget, rejectBudget >>

ClientApplyPatch ==
  /\ wireQueue # <<>>
  /\ wireQueue[1].kind = "patch"
  /\ clientSynced
  /\ LET f == wireQueue[1]
         mismatch == (f.predecessor # clientCursor \/ f.pubGen # clientPubGen)
     IN IF FAULT_MODE # "skip_gap" /\ mismatch THEN
          \* Gap detected (profile-store.ts:88-93 -> profile-sync.ts:220-224): drop & re-bootstrap
          /\ clientSynced' = FALSE
          /\ clientGen' = 1
          /\ clientPubGen' = 1
          /\ clientThrough' = 0
          /\ clientDay' = 1
          /\ clientCursor' = ZeroCursor
          /\ clientProj' = EmptyProjection
          /\ clientBootGen' = 1
          /\ clientBootSeq' = 0
          /\ streamActive' = FALSE
          /\ wireQueue' = <<>>
          /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                          opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                          streamFacts, streamGen, streamPubGen, streamThrough, streamAfter,
                          streamDay, streamBootGen, streamBootSeq,
                          gapBudget, reconnectBudget, rejectBudget >>
        ELSE
          /\ clientGen' = f.gen
          /\ clientPubGen' = f.pubGen
          /\ clientThrough' = f.through
          /\ clientDay' = f.day
          /\ clientCursor' = f.cursor
          /\ clientProj' = ApplyPatchDelta(clientProj, f.delta)
          /\ wireQueue' = <<>>
          /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                          opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                          streamActive, streamFacts, streamGen, streamPubGen, streamThrough,
                          streamAfter, streamDay, streamBootGen, streamBootSeq,
                          clientSynced, clientBootGen, clientBootSeq,
                          gapBudget, reconnectBudget, rejectBudget >>

ClientApplyReset ==
  /\ wireQueue # <<>>
  /\ wireQueue[1].kind = "reset"
  /\ clientSynced' = FALSE
  /\ clientGen' = 1
  /\ clientPubGen' = 1
  /\ clientThrough' = 0
  /\ clientDay' = 1
  /\ clientCursor' = ZeroCursor
  /\ clientProj' = EmptyProjection
  /\ clientBootGen' = 1
  /\ clientBootSeq' = 0
  /\ streamActive' = FALSE
  /\ wireQueue' = <<>>
  /\ UNCHANGED << storeTasks, storeDeps, storeSeries, storeGen, storePubGen, purgedTasks,
                  opLog, envDay, writesLeft, cutHistory, movePairs, purgeBarriers, restoreBarriers,
                  streamFacts, streamGen, streamPubGen, streamThrough, streamAfter,
                  streamDay, streamBootGen, streamBootSeq,
                  gapBudget, reconnectBudget, rejectBudget >>

\* Explicit caught-up terminal stutter so TLC checks recovery without false deadlock
Quiescent ==
  /\ clientSynced
  /\ streamActive
  /\ wireQueue = <<>>
  /\ streamGen = storeGen
  /\ streamPubGen = storePubGen
  /\ streamAfter = Len(opLog)
  /\ clientThrough = streamThrough
  /\ clientDay = streamDay
  /\ streamDay = envDay
  /\ UNCHANGED vars

-----------------------------------------------------------------------------
\* Next-State Relation
-----------------------------------------------------------------------------

Next ==
  \/ \E p \in PROFILES, t \in TASKS, due \in {0, 1}, s \in SeriesOrNone :
       StoreCreateTask(p, t, due, s)
  \/ \E t \in TASKS : StoreCompleteTask(t)
  \/ \E t \in TASKS : StoreEditTaskDue(t)
  \/ \E t \in TASKS : StoreEditSeriesRule(t)
  \/ \E t \in TASKS : StoreDeleteTask(t)
  \/ \E d \in TASKS, b \in TASKS : StoreAddDependency(d, b)
  \/ \E t \in TASKS, dst \in PROFILES : StoreMoveTask(t, dst)
  \/ \E p \in PROFILES : StoreRejectedOp(p)
  \/ \E t \in TASKS, red \in BOOLEAN : StorePurgeTask(t, red)
  \/ StoreRestoreDatabase
  \/ AdvanceEnvDay
  \/ ServerBootstrap
  \/ ServerViewClockRollover
  \/ ServerTailBatch
  \/ DropPatchFrame
  \/ ClientReconnectExpired
  \/ ClientApplyBootstrap
  \/ ClientApplyPatch
  \/ ClientApplyReset
  \/ Quiescent

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
\* Proven Safety Invariants
-----------------------------------------------------------------------------

TypeOK ==
  /\ storeTasks \in [TASKS -> TaskRecords]
  /\ storeDeps \subseteq (TASKS \X TASKS)
  /\ storeSeries \in [PROFILES -> [SERIES -> 0..2]]
  /\ storeGen \in 1..MAX_GEN
  /\ storePubGen \in 1..MAX_GEN
  /\ purgedTasks \subseteq TASKS
  /\ Len(opLog) <= MAX_SEQ
  /\ \A i \in 1..Len(opLog) : opLog[i] \in OpEntries
  /\ envDay \in DAYS
  /\ writesLeft \in 0..MAX_WRITES
  /\ streamActive \in BOOLEAN
  /\ streamFacts \in FactRecords
  /\ streamGen \in 1..MAX_GEN
  /\ streamPubGen \in 1..MAX_GEN
  /\ streamThrough \in 0..MAX_SEQ
  /\ streamAfter \in 0..MAX_SEQ
  /\ streamDay \in DAYS
  /\ streamBootGen \in 1..MAX_GEN
  /\ streamBootSeq \in 0..MAX_SEQ
  /\ Len(wireQueue) <= 1
  /\ clientSynced \in BOOLEAN
  /\ clientGen \in 1..MAX_GEN
  /\ clientPubGen \in 1..MAX_GEN
  /\ clientThrough \in 0..MAX_SEQ
  /\ clientDay \in DAYS
  /\ clientProj \in ProjectionRecords
  /\ clientBootGen \in 1..MAX_GEN
  /\ clientBootSeq \in 0..MAX_SEQ
  /\ gapBudget \in 0..GAP_BUDGET
  /\ reconnectBudget \in 0..RECONNECT_BUDGET
  /\ rejectBudget \in 0..REJECT_BUDGET

\* Core Patch-Replay Equivalence (ADR-0007):
\* Whenever the client is synced at position (gen, through) on day clientDay,
\* its projected tasks, dependencies, series, graph, counts, and planning views
\* are IDENTICAL to deriveProfile(readProfileFacts(store_at(gen, through)), clientDay).
ReplayEqualsFullRead ==
  clientSynced =>
    /\ <<clientGen, clientThrough>> \in DOMAIN cutHistory
    /\ LET snap == cutHistory[<<clientGen, clientThrough>>]
       IN /\ clientPubGen = snap.pubGen
          /\ clientProj = DeriveProfile(ReadProfileFacts(snap, SUB_PROFILE), clientDay)

\* Generation Barrier Reset Safety:
\* Crossing a Purge or Restore barrier never silently advances or applies
\* post-barrier patches onto a pre-barrier stream or client snapshot.
GenerationBarrierForcesReset ==
  /\ (clientSynced =>
        /\ clientGen = clientBootGen
        /\ \A b \in purgeBarriers :
             /\ ~(clientGen = b[1] /\ clientThrough >= b[3])
             /\ ~(clientGen = b[2] /\ clientBootGen < b[2])
        /\ \A r \in restoreBarriers :
             /\ ~(clientGen = r[1] /\ clientPubGen = r[4])
             /\ ~(clientGen = r[2] /\ clientBootGen < r[2]))
  /\ (streamActive =>
        /\ streamGen = streamBootGen
        /\ \A b \in purgeBarriers :
             /\ ~(streamGen = b[1] /\ streamThrough >= b[3])
             /\ ~(streamGen = b[1] /\ streamAfter >= b[3])
             /\ ~(streamGen = b[2] /\ streamBootGen < b[2])
        /\ \A r \in restoreBarriers :
             /\ ~(streamGen = r[1] /\ streamPubGen = r[4])
             /\ ~(streamGen = r[2] /\ streamBootGen < r[2]))

\* Atomic Move Cut Consistency:
\* Paired TaskMovedOut (depSeq) / TaskMovedIn (arrSeq = depSeq + 1) advances
\* stream and client cuts atomically to arrSeq; half-move depSeq is never exposed.
MoveCutConsistency ==
  \A m \in movePairs :
    LET g      == m[1]
        depSeq == m[2]
        arrSeq == m[3]
        t      == m[4]
        src    == m[5]
        dst    == m[6]
    IN /\ <<g, depSeq>> \notin DOMAIN cutHistory
       /\ <<g, arrSeq>> \in DOMAIN cutHistory
       /\ cutHistory[<<g, arrSeq>>].tasks[t].present
       /\ cutHistory[<<g, arrSeq>>].tasks[t].profile = dst
       /\ (streamActive => ~(streamGen = g /\ streamThrough = depSeq))
       /\ (clientSynced => ~(clientGen = g /\ clientThrough = depSeq))
       /\ ((clientSynced /\ clientGen = g /\ clientThrough = arrSeq) =>
            /\ (SUB_PROFILE = src =>
                  /\ ~clientProj.tasks[t].present
                  /\ \A e \in clientProj.deps : e[1] # t /\ e[2] # t)
            /\ (SUB_PROFILE = dst =>
                  clientProj.tasks[t].present))

=============================================================================
\* Modification History
\* Created for M8-3 formal verification of Patch Replay Equivalence.
