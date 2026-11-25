---------------------------- MODULE DependencyDag ----------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  N,
  Limit,
  Scenario,
  Mutation

VARIABLES
  edges,
  tasks,
  versions,
  lock,
  pc,
  cmd,
  txEdges,
  txTasks,
  txVersions,
  pending,
  history,
  rejected,
  splitActive

vars == <<
  edges, tasks, versions, lock, pc, cmd,
  txEdges, txTasks, txVersions, pending, history, rejected, splitActive
>>

Tasks == 1..N
Writers == IF Scenario \in {"boundary13", "boundary14"} THEN {"w1"} ELSE {"w1", "w2"}
Statuses == {"open", "snoozed", "done", "cancelled"}
Unresolved(s) == s \in {"open", "snoozed"}

Edge(dep, blk) == <<dep, blk>>
Blockers(g, t) == { e[2] : e \in { x \in g : x[1] = t } }
Dependents(g, t) == { e[1] : e \in { x \in g : x[2] = t } }
Incident(g, t) == { e \in g : e[1] = t \/ e[2] = t }

RECURSIVE ReachStep(_, _, _)
ReachStep(g, S, steps) ==
  IF steps = 0 \/ S = {} THEN S
  ELSE LET next == S \cup { e[2] : e \in { x \in g : x[1] \in S } } IN
       IF next = S THEN S ELSE ReachStep(g, next, steps - 1)

ReachUpstream(g, t) == ReachStep(g, Blockers(g, t), N)
DAG(g) == \A t \in Tasks : t \notin ReachUpstream(g, t)

RECURSIVE ReachWithin(_, _, _)
ReachWithin(g, S, k) ==
  IF k = 0 THEN S
  ELSE ReachWithin(g, S \cup { e[2] : e \in { x \in g : x[1] \in S } }, k - 1)

Dist(g, a, b) ==
  CHOOSE k \in 0..N :
    /\ b \in ReachWithin(g, {a}, k)
    /\ \A j \in 0..(k - 1) : b \notin ReachWithin(g, {a}, j)

RECURSIVE UpstreamPath(_, _, _, _)
UpstreamPath(g, a, b, k) ==
  IF k = 0 THEN <<b>>
  ELSE LET candidates == { t \in Blockers(g, a) : b \in ReachWithin(g, {t}, k - 1) }
           next == CHOOSE t \in candidates : \A u \in candidates : t <= u
       IN <<a>> \o UpstreamPath(g, next, b, k - 1)

ReverseSeq(s) == [ i \in 1..Len(s) |-> s[Len(s) - i + 1] ]

MinSeq(s) ==
  CHOOSE m \in { s[i] : i \in 1..Len(s) } :
    \A j \in 1..Len(s) : m <= s[j]

ClosedCycle(upPath) ==
  LET arrow == ReverseSeq(upPath)
      smallest == MinSeq(arrow)
      pivot == CHOOSE i \in 1..Len(arrow) : arrow[i] = smallest
      rotated == SubSeq(arrow, pivot, Len(arrow)) \o SubSeq(arrow, 1, pivot - 1)
  IN rotated \o <<rotated[1]>>

ValidCycleWitness(cand, dep, blk, path) ==
  /\ Len(path) >= 2
  /\ path[1] = path[Len(path)]
  /\ \A i \in 1..(Len(path) - 1) : <<path[i + 1], path[i]>> \in cand
  /\ \A i, j \in 1..(Len(path) - 1) : i # j => path[i] # path[j]
  /\ \A i \in 1..(Len(path) - 1) : path[1] <= path[i]
  /\ \E i \in 1..(Len(path) - 1) : path[i] = blk /\ path[i + 1] = dep

(* ---------- Scenario Seeds ---------- *)

SeedEdges ==
  CASE Scenario = "transitive-cycle" -> {Edge(2, 1), Edge(3, 2)}
    [] Scenario = "unchanged" -> {Edge(2, 1)}
    [] Scenario = "boundary13" -> {Edge(N, b) : b \in 1..12}
    [] Scenario = "boundary14" -> {Edge(N, b) : b \in 1..13}
    [] Scenario = "reopen" -> {Edge(2, 1)}
    [] Scenario = "delete-with-deps" -> {Edge(2, 1), Edge(1, 3)}
    [] Scenario = "delete-fingerprint" -> {Edge(2, 1)}
    [] Scenario = "complete-and-move" -> {Edge(2, 1)}
    [] OTHER -> {}

SeedProfile(t) ==
  IF Scenario = "self-and-profiles" /\ t = 3 THEN 2 ELSE 1

SeedStatus(t) ==
  IF Scenario = "reopen" /\ t \in {1, 2} THEN "done" ELSE "open"

SeedTasks == [t \in Tasks |-> [status |-> SeedStatus(t), alive |-> TRUE, profile |-> SeedProfile(t)]]
SeedVersions == [t \in Tasks |-> 1]

Cmd(kind, target, blocker, profile, withDeps, checkFp) == [
  kind |-> kind,
  target |-> target,
  blocker |-> blocker,
  profile |-> profile,
  expectedVersion |-> 1,
  withDeps |-> withDeps,
  checkFp |-> checkFp,
  fingerprint |-> {}
]

ScenarioCmds(w) ==
  CASE Scenario = "concurrent-add" ->
         IF w = "w1"
         THEN {Cmd("add", 2, 1, 1, FALSE, FALSE)}
         ELSE {Cmd("add", 1, 2, 1, FALSE, FALSE)}
    [] Scenario = "transitive-cycle" ->
         IF w = "w1"
         THEN {Cmd("add", 1, 3, 1, FALSE, FALSE)}
         ELSE {Cmd("remove", 2, 1, 1, FALSE, FALSE)}
    [] Scenario = "self-and-profiles" ->
         IF w = "w1"
         THEN {Cmd("add", 1, 1, 1, FALSE, FALSE)}
         ELSE {Cmd("add", 2, 3, 1, FALSE, FALSE)}
    [] Scenario = "unchanged" ->
         IF w = "w1"
         THEN {Cmd("cancel", 2, 2, 1, FALSE, FALSE)}
         ELSE {Cmd("add", 2, 1, 1, FALSE, FALSE), Cmd("remove", 2, 3, 1, FALSE, FALSE)}
    [] Scenario = "boundary13" ->
         {Cmd("add", N, 13, 1, FALSE, FALSE)}
    [] Scenario = "boundary14" ->
         {Cmd("add", N, 14, 1, FALSE, FALSE)}
    [] Scenario = "reopen" ->
         IF w = "w1"
         THEN {Cmd("reopen", 1, 1, 1, FALSE, FALSE)}
         ELSE {Cmd("reopen", 2, 2, 1, FALSE, FALSE), Cmd("add", 2, 3, 1, FALSE, FALSE)}
    [] Scenario = "delete-with-deps" ->
         IF w = "w1"
         THEN {Cmd("delete", 1, 1, 1, TRUE, TRUE)}
         ELSE {Cmd("add", 2, 3, 1, FALSE, FALSE)}
    [] Scenario = "delete-fingerprint" ->
         IF w = "w1"
         THEN {Cmd("delete", 1, 1, 1, TRUE, TRUE), Cmd("delete", 1, 1, 1, FALSE, FALSE)}
         ELSE {Cmd("add", 1, 3, 1, FALSE, FALSE)}
    [] Scenario = "complete-and-move" ->
         IF w = "w1"
         THEN {Cmd("complete", 1, 1, 1, FALSE, FALSE),
               Cmd("cancel", 1, 1, 1, FALSE, FALSE),
               Cmd("move", 1, 2, 1, FALSE, FALSE)}
         ELSE {Cmd("complete", 2, 2, 1, FALSE, FALSE),
               Cmd("add", 2, 3, 1, FALSE, FALSE)}
    [] OTHER ->
         {Cmd("cancel", 1, 1, 1, FALSE, FALSE)}

EmptyPending == [
  outcome |-> "none",
  kind |-> "none",
  target |-> 1,
  blocker |-> 1,
  added |-> {},
  removed |-> {},
  newStatus |-> "open",
  newAlive |-> TRUE,
  newProfile |-> 1,
  bumped |-> {},
  reason |-> "none",
  witness |-> <<>>,
  candidateEdges |-> {}
]

Init ==
  /\ edges = SeedEdges
  /\ tasks = SeedTasks
  /\ versions = SeedVersions
  /\ lock = "none"
  /\ pc = [w \in Writers |-> "idle"]
  /\ cmd = [w \in Writers |-> Cmd("cancel", 1, 1, 1, FALSE, FALSE)]
  /\ txEdges = [w \in Writers |-> SeedEdges]
  /\ txTasks = [w \in Writers |-> SeedTasks]
  /\ txVersions = [w \in Writers |-> SeedVersions]
  /\ pending = [w \in Writers |-> EmptyPending]
  /\ history = <<>>
  /\ rejected = <<>>
  /\ splitActive = FALSE

(* ---------- Transitions ---------- *)

Propose(w) ==
  /\ pc[w] = "idle"
  /\ \E c \in ScenarioCmds(w) :
       /\ cmd' = [cmd EXCEPT ![w] = [
            c EXCEPT !.expectedVersion = versions[c.target],
                     !.fingerprint = Incident(edges, c.target)
          ]]
       /\ pc' = [pc EXCEPT ![w] = "begin"]
  /\ UNCHANGED <<edges, tasks, versions, lock, txEdges, txTasks,
                 txVersions, pending, history, rejected, splitActive>>

Begin(w) ==
  /\ pc[w] = "begin"
  /\ (Mutation # "no_lock" => lock = "none")
  /\ lock' = IF Mutation # "no_lock" THEN w ELSE lock
  /\ txEdges' = [txEdges EXCEPT ![w] = edges]
  /\ txTasks' = [txTasks EXCEPT ![w] = tasks]
  /\ txVersions' = [txVersions EXCEPT ![w] = versions]
  /\ pc' = [pc EXCEPT ![w] = "resolve"]
  /\ UNCHANGED <<edges, tasks, versions, cmd, pending, history, rejected, splitActive>>

ResolveDependency(w, c, g, ts, vs) ==
  LET dep == c.target
      blk == c.blocker
      depTask == ts[dep]
      blkTask == ts[blk]
      sameProfile == depTask.alive /\ blkTask.alive /\
                     depTask.profile = c.profile /\ blkTask.profile = c.profile
      bothAlive == depTask.alive /\ blkTask.alive
      exists == Edge(dep, blk) \in g
      effLimit == IF Mutation = "limit_off_by_one" THEN Limit + 1 ELSE Limit
  IN
  IF (IF Mutation = "cross_profile" THEN ~bothAlive ELSE ~sameProfile) THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = c.kind,
       !.target = dep, !.blocker = blk, !.reason = "dependency_profile_mismatch"]
  ELSE IF (c.kind = "add" /\ exists) \/ (c.kind = "remove" /\ ~exists) THEN
    (* resolve-dependency.ts:120-128: idempotent Unchanged short-circuits BEFORE CAS *)
    [EmptyPending EXCEPT !.outcome = "unchanged", !.kind = c.kind,
       !.target = dep, !.blocker = blk]
  ELSE IF vs[dep] # c.expectedVersion THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = c.kind,
       !.target = dep, !.blocker = blk, !.reason = "conflict"]
  ELSE IF c.kind = "remove" THEN
    [EmptyPending EXCEPT !.outcome = "accepted", !.kind = "remove",
       !.target = dep, !.blocker = blk, !.removed = {Edge(dep, blk)},
       !.bumped = {dep}]
  ELSE
    IF Mutation # "no_cycle_check" /\ (dep = blk \/ dep \in ReachUpstream(g, blk)) THEN
      LET rawWitness == ClosedCycle(UpstreamPath(g, blk, dep, Dist(g, blk, dep)))
          wit == IF Mutation = "bad_witness" THEN <<dep>> ELSE rawWitness
      IN [EmptyPending EXCEPT !.outcome = "refused", !.kind = "add",
            !.target = dep, !.blocker = blk, !.reason = "dependency_cycle",
            !.witness = wit, !.candidateEdges = g \cup {Edge(dep, blk)}]
    ELSE IF Cardinality(Blockers(g, dep)) + 1 > effLimit THEN
      [EmptyPending EXCEPT !.outcome = "refused", !.kind = "add",
         !.target = dep, !.blocker = blk, !.reason = "too_many_dependencies"]
    ELSE IF depTask.status = "done" /\ Unresolved(blkTask.status) THEN
      [EmptyPending EXCEPT !.outcome = "refused", !.kind = "add",
         !.target = dep, !.blocker = blk, !.reason = "blocked"]
    ELSE
      [EmptyPending EXCEPT !.outcome = "accepted", !.kind = "add",
         !.target = dep, !.blocker = blk, !.added = {Edge(dep, blk)},
         !.bumped = {dep}]

ResolveTransition(w, c, g, ts, vs) ==
  LET t == c.target
      before == ts[t]
      newStatus == CASE c.kind = "complete" -> "done"
                     [] c.kind = "cancel" -> "cancelled"
                     [] OTHER -> "open"
  IN
  IF ~before.alive \/ before.profile # c.profile THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = c.kind,
       !.target = t, !.reason = "profile_mismatch"]
  ELSE IF vs[t] # c.expectedVersion THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = c.kind,
       !.target = t, !.reason = "conflict"]
  ELSE IF (c.kind = "reopen" /\ before.status = "open")
       \/ (c.kind \in {"complete", "cancel"} /\ ~Unresolved(before.status)) THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = c.kind,
       !.target = t, !.reason = "validation"]
  ELSE IF c.kind = "complete" /\ (\E b \in Blockers(g, t) : Unresolved(ts[b].status)) THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = "complete",
       !.target = t, !.reason = "blocked"]
  ELSE IF c.kind = "reopen"
       /\ Mutation # "reopen_unchecked"
       /\ ~Unresolved(before.status)
       /\ (\E d \in Dependents(g, t) : ts[d].status = "done") THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = "reopen",
       !.target = t, !.reason = "blocks_done_task"]
  ELSE
    [EmptyPending EXCEPT !.outcome = "accepted", !.kind = c.kind,
       !.target = t, !.newStatus = newStatus,
       !.newAlive = before.alive, !.newProfile = before.profile,
       !.bumped = {t}]

ResolveDelete(w, c, g, ts, vs) ==
  LET t == c.target
      before == ts[t]
      inc == Incident(g, t)
      changed == c.checkFp /\ c.fingerprint # inc
      refusedDeps == changed \/ (inc # {} /\ ~c.withDeps)
      deps == Dependents(g, t)
  IN
  IF ~before.alive \/ before.profile # c.profile THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = "delete",
       !.target = t, !.reason = "profile_mismatch"]
  ELSE IF refusedDeps THEN
    (* resolve-delete.ts:107-136 checks fingerprint & --with-dependencies before CAS *)
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = "delete",
       !.target = t, !.reason = "has_dependencies"]
  ELSE IF vs[t] # c.expectedVersion THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = "delete",
       !.target = t, !.reason = "conflict"]
  ELSE
    [EmptyPending EXCEPT !.outcome = "accepted", !.kind = "delete",
       !.target = t, !.removed = inc,
       !.newStatus = before.status, !.newAlive = FALSE,
       !.newProfile = before.profile, !.bumped = {t} \cup deps]

ResolveMove(w, c, g, ts, vs) ==
  LET t == c.target
      dest == c.blocker
      before == ts[t]
      inc == Incident(g, t)
      deps == Dependents(g, t)
  IN
  IF ~before.alive \/ before.profile # c.profile THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = "move",
       !.target = t, !.reason = "profile_mismatch"]
  ELSE IF vs[t] # c.expectedVersion THEN
    [EmptyPending EXCEPT !.outcome = "refused", !.kind = "move",
       !.target = t, !.reason = "conflict"]
  ELSE
    [EmptyPending EXCEPT !.outcome = "accepted", !.kind = "move",
       !.target = t, !.removed = inc,
       !.newStatus = before.status, !.newAlive = before.alive,
       !.newProfile = dest, !.bumped = {t} \cup deps]

Resolve(w) ==
  /\ pc[w] = "resolve"
  /\ LET c == cmd[w]
         p == CASE c.kind \in {"add", "remove"} ->
                     ResolveDependency(w, c, txEdges[w], txTasks[w], txVersions[w])
                [] c.kind \in {"complete", "cancel", "reopen"} ->
                     ResolveTransition(w, c, txEdges[w], txTasks[w], txVersions[w])
                [] c.kind = "delete" ->
                     ResolveDelete(w, c, txEdges[w], txTasks[w], txVersions[w])
                [] OTHER ->
                     ResolveMove(w, c, txEdges[w], txTasks[w], txVersions[w])
     IN
     /\ pending' = [pending EXCEPT ![w] = p]
     /\ IF p.outcome = "unchanged" THEN
          /\ lock' = IF lock = w THEN "none" ELSE lock
          /\ pc' = [pc EXCEPT ![w] = "done"]
        ELSE IF p.outcome = "refused" THEN
          /\ lock' = IF lock = w THEN "none" ELSE lock
          /\ pc' = [pc EXCEPT ![w] = "reject_wait"]
        ELSE
          /\ pc' = [pc EXCEPT ![w] = "commit"]
          /\ UNCHANGED lock
  /\ UNCHANGED <<edges, tasks, versions, cmd, txEdges, txTasks,
                 txVersions, history, rejected, splitActive>>

Commit(w) ==
  /\ pc[w] = "commit"
  /\ LET p == pending[w]
         preEdges == edges
         preTasks == tasks
         preVersions == versions
     IN
     IF p.kind = "delete" /\ Mutation = "split_delete" THEN
       (* Mutant: soft-deletes task before removing incident edges *)
       /\ tasks' = [tasks EXCEPT ![p.target].alive = FALSE]
       /\ splitActive' = TRUE
       /\ pc' = [pc EXCEPT ![w] = "split_cleanup"]
       /\ UNCHANGED <<edges, versions, lock, cmd, txEdges, txTasks,
                      txVersions, pending, history, rejected>>
     ELSE
       /\ edges' = (edges \ p.removed) \cup p.added
       /\ tasks' = IF p.kind \in {"complete", "cancel", "reopen", "delete", "move"}
                   THEN [tasks EXCEPT ![p.target] = [
                          status |-> p.newStatus,
                          alive |-> p.newAlive,
                          profile |-> p.newProfile
                        ]]
                   ELSE tasks
       /\ versions' = [t \in Tasks |->
                         versions[t] + (IF t \in p.bumped THEN 1 ELSE 0)]
       /\ history' = Append(history, [
            writer |-> w,
            kind |-> p.kind,
            target |-> p.target,
            blocker |-> p.blocker,
            added |-> p.added,
            removed |-> p.removed,
            bumped |-> p.bumped,
            preEdges |-> preEdges,
            postEdges |-> edges',
            preTasks |-> preTasks,
            postTasks |-> tasks',
            preVersions |-> preVersions,
            postVersions |-> versions'
          ])
       /\ lock' = IF lock = w THEN "none" ELSE lock
       /\ pc' = [pc EXCEPT ![w] = "done"]
       /\ UNCHANGED <<cmd, txEdges, txTasks, txVersions, pending, rejected, splitActive>>

SplitCleanup(w) ==
  /\ pc[w] = "split_cleanup"
  /\ LET p == pending[w] IN
     /\ edges' = edges \ p.removed
     /\ versions' = [t \in Tasks |->
                       versions[t] + (IF t \in p.bumped THEN 1 ELSE 0)]
     /\ splitActive' = FALSE
     /\ lock' = IF lock = w THEN "none" ELSE lock
     /\ pc' = [pc EXCEPT ![w] = "done"]
     /\ UNCHANGED <<tasks, cmd, txEdges, txTasks, txVersions,
                    pending, history, rejected>>

RejectCommit(w) ==
  /\ pc[w] = "reject_wait"
  /\ (Mutation # "no_lock" => lock = "none")
  /\ LET p == pending[w] IN
     /\ rejected' = Append(rejected, [
          writer |-> w,
          kind |-> p.kind,
          dependent |-> p.target,
          blocker |-> p.blocker,
          reason |-> p.reason,
          witness |-> p.witness,
          candidateEdges |-> p.candidateEdges
        ])
     /\ pc' = [pc EXCEPT ![w] = "done"]
     /\ UNCHANGED <<edges, tasks, versions, lock, cmd, txEdges, txTasks,
                    txVersions, pending, history, splitActive>>

Next ==
  \E w \in Writers :
    Propose(w) \/ Begin(w) \/ Resolve(w)
    \/ Commit(w) \/ SplitCleanup(w) \/ RejectCommit(w)

Spec == Init /\ [][Next]_vars

(* ---------- Invariants ---------- *)

TypeOK ==
  /\ edges \subseteq (Tasks \X Tasks)
  /\ tasks \in [Tasks -> [status : Statuses, alive : BOOLEAN, profile : {1, 2}]]
  /\ versions \in [Tasks -> 1..4]
  /\ lock \in Writers \cup {"none"}
  /\ pc \in [Writers -> {"idle", "begin", "resolve", "commit", "split_cleanup", "reject_wait", "done"}]
  /\ splitActive \in BOOLEAN

Acyclic == DAG(edges)

NoDanglingEdges ==
  \A e \in edges : tasks[e[1]].alive /\ tasks[e[2]].alive

SameProfileEdges ==
  \A e \in edges : tasks[e[1]].profile = tasks[e[2]].profile

DegreeBound ==
  \A t \in Tasks : Cardinality(Blockers(edges, t)) <= Limit

DoneBlockerSafety ==
  \A e \in edges :
    tasks[e[1]].status = "done" => ~Unresolved(tasks[e[2]].status)

CycleWitnessSound ==
  \A i \in 1..Len(rejected) :
    rejected[i].reason = "dependency_cycle" =>
      ValidCycleWitness(
        rejected[i].candidateEdges,
        rejected[i].dependent,
        rejected[i].blocker,
        rejected[i].witness
      )

DeleteAtomicity ==
  /\ ~splitActive
  /\ \A i \in 1..Len(history) :
       LET h == history[i] IN
       h.kind = "delete" =>
         /\ h.removed = Incident(h.preEdges, h.target)
         /\ Incident(h.postEdges, h.target) = {}
         /\ ~h.postTasks[h.target].alive
         /\ h.bumped = ({h.target} \cup Dependents(h.removed, h.target))
         /\ \A t \in Tasks :
              h.postVersions[t] = h.preVersions[t] + (IF t \in h.bumped THEN 1 ELSE 0)

=============================================================================
