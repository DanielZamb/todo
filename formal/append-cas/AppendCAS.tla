------------------------------ MODULE AppendCAS ------------------------------
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  Writers,
  Tasks,
  MaxVersion,
  MaxGen,
  AllowCreate,
  AllowPreview,
  AllowGenBump,
  AllowCrash,
  AllowAuthFail,
  CheckCAS,
  UseWriterLock,
  AtomicWriteTx,
  CheckGenerationInTx1,
  CheckGenerationInTx2,
  PreviewLogsOpLog

VARIABLES
  dbTasks,
  dbOpLog,
  dbGen,
  writerLock,
  pc,
  cmd,
  txTasks,
  txGen,
  pendingTask,
  pendingEntry,
  refusal,
  result

vars == <<
  dbTasks, dbOpLog, dbGen, writerLock,
  pc, cmd, txTasks, txGen, pendingTask, pendingEntry, refusal, result
>>

CmdKinds == {"create", "edit", "delete", "delete_preview"}
Outcomes == {"committed", "rejected"}
Reasons == {"none", "conflict", "stale_generation", "profile_mismatch"}
ResultKinds == {
  "none", "committed", "conflict", "refused",
  "preview", "failed_refusal", "crashed"
}
PCs == {
  "idle", "tx1_begin", "tx1_resolve", "tx1_record",
  "tx1_project", "tx1_commit", "tx2_wait", "tx2_commit", "done"
}

TaskRecords == [
  exists : BOOLEAN,
  version : 0..MaxVersion,
  content : {0} \cup Writers,
  deleted : BOOLEAN
]

CmdRecords == [
  kind : CmdKinds,
  task : Tasks,
  expectedVersion : 0..MaxVersion,
  callerGen : 1..MaxGen,
  authOk : BOOLEAN
]

LogEntries == [
  writer : Writers,
  task : Tasks,
  kind : CmdKinds,
  outcome : Outcomes,
  reason : Reasons,
  expectedVersion : 0..MaxVersion,
  fromVersion : 0..MaxVersion,
  toVersion : 0..MaxVersion,
  content : {0} \cup Writers,
  afterDeleted : BOOLEAN,
  callerGen : 1..MaxGen,
  txGen : 1..MaxGen,
  recordedGen : 1..MaxGen,
  isPreview : BOOLEAN
]

RefusalRecords == [
  reason : Reasons,
  txGen : 1..MaxGen,
  callerGen : 1..MaxGen,
  fromVersion : 0..MaxVersion
]

ResultRecords == [
  kind : ResultKinds,
  seq : Nat
]

InitialTask(t) ==
  IF t = 1
  THEN [exists |-> TRUE, version |-> 1, content |-> 0, deleted |-> FALSE]
  ELSE [exists |-> FALSE, version |-> 0, content |-> 0, deleted |-> FALSE]

ZeroTask == [exists |-> FALSE, version |-> 0, content |-> 0, deleted |-> FALSE]

ZeroEntry == [
  writer |-> CHOOSE w \in Writers : TRUE,
  task |-> 1,
  kind |-> "edit",
  outcome |-> "rejected",
  reason |-> "none",
  expectedVersion |-> 0,
  fromVersion |-> 0,
  toVersion |-> 0,
  content |-> 0,
  afterDeleted |-> FALSE,
  callerGen |-> 1,
  txGen |-> 1,
  recordedGen |-> 1,
  isPreview |-> FALSE
]

ZeroRefusal == [reason |-> "none", txGen |-> 1, callerGen |-> 1, fromVersion |-> 0]

Init ==
  /\ dbTasks = [t \in Tasks |-> InitialTask(t)]
  /\ dbOpLog = <<>>
  /\ dbGen = 1
  /\ writerLock = 0
  /\ pc = [w \in Writers |-> "idle"]
  /\ cmd = [w \in Writers |-> [
       kind |-> "edit",
       task |-> 1,
       expectedVersion |-> 1,
       callerGen |-> 1,
       authOk |-> TRUE
     ]]
  /\ txTasks = [w \in Writers |-> [t \in Tasks |-> InitialTask(t)]]
  /\ txGen = [w \in Writers |-> 1]
  /\ pendingTask = [w \in Writers |-> ZeroTask]
  /\ pendingEntry = [w \in Writers |-> ZeroEntry]
  /\ refusal = [w \in Writers |-> ZeroRefusal]
  /\ result = [w \in Writers |-> [kind |-> "none", seq |-> 0]]

AllowedCmds ==
  {"edit", "delete"}
  \cup (IF AllowCreate THEN {"create"} ELSE {})
  \cup (IF AllowPreview THEN {"delete_preview"} ELSE {})

AllowedAuth ==
  IF AllowAuthFail THEN {TRUE, FALSE} ELSE {TRUE}

Propose(w) ==
  /\ pc[w] = "idle"
  /\ \E k \in AllowedCmds, t \in Tasks, auth \in AllowedAuth :
       /\ (k = "create" => (t # 1 /\ dbTasks[t].exists = FALSE))
       /\ (k # "create" => t = 1)
       /\ cmd' = [cmd EXCEPT ![w] = [
            kind |-> k,
            task |-> t,
            expectedVersion |-> IF k = "create" THEN 0 ELSE dbTasks[t].version,
            callerGen |-> dbGen,
            authOk |-> auth
          ]]
       /\ pc' = [pc EXCEPT ![w] = "tx1_begin"]
  /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, writerLock, txTasks, txGen,
                 pendingTask, pendingEntry, refusal, result>>

(* Models an exclusive generation-bumping write such as Purge or Restore *)
BumpGeneration ==
  /\ AllowGenBump
  /\ dbGen < MaxGen
  /\ writerLock = 0
  /\ dbGen' = dbGen + 1
  /\ UNCHANGED <<dbTasks, dbOpLog, writerLock, pc, cmd, txTasks, txGen,
                 pendingTask, pendingEntry, refusal, result>>

Tx1Begin(w) ==
  /\ pc[w] = "tx1_begin"
  /\ (UseWriterLock => writerLock = 0)
  /\ writerLock' = IF UseWriterLock THEN w ELSE writerLock
  /\ txTasks' = [txTasks EXCEPT ![w] = dbTasks]
  /\ txGen' = [txGen EXCEPT ![w] = dbGen]
  /\ pc' = [pc EXCEPT ![w] = "tx1_resolve"]
  /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, cmd, pendingTask, pendingEntry,
                 refusal, result>>

ResolveReason(w) ==
  LET c == cmd[w]
      cur == txTasks[w][c.task]
      stale == c.callerGen # txGen[w]
  IN IF CheckGenerationInTx1 /\ stale THEN "stale_generation"
     ELSE IF ~c.authOk THEN "profile_mismatch"
     ELSE IF c.kind = "create" THEN
       IF cur.exists THEN "conflict" ELSE "none"
     ELSE
       IF ~cur.exists \/ cur.deleted THEN "profile_mismatch"
       ELSE IF CheckCAS /\ cur.version # c.expectedVersion THEN "conflict"
       ELSE "none"

Tx1Resolve(w) ==
  /\ pc[w] = "tx1_resolve"
  /\ LET c == cmd[w]
         cur == txTasks[w][c.task]
         reason == ResolveReason(w)
         isPrev == c.kind = "delete_preview"
         fromVer == IF c.kind = "create" THEN 0 ELSE c.expectedVersion
         nextVer == IF c.kind = "create" THEN 1 ELSE cur.version + 1
     IN IF reason # "none" THEN
          IF isPrev THEN
            /\ IF PreviewLogsOpLog THEN
                 dbOpLog' = Append(dbOpLog, [
                   writer |-> w,
                   task |-> c.task,
                   kind |-> c.kind,
                   outcome |-> "rejected",
                   reason |-> reason,
                   expectedVersion |-> c.expectedVersion,
                   fromVersion |-> fromVer,
                   toVersion |-> 0,
                   content |-> 0,
                   afterDeleted |-> FALSE,
                   callerGen |-> c.callerGen,
                   txGen |-> txGen[w],
                   recordedGen |-> dbGen,
                   isPreview |-> TRUE
                 ])
               ELSE UNCHANGED dbOpLog
            /\ result' = [result EXCEPT ![w] = [
                 kind |-> IF reason = "conflict" THEN "conflict" ELSE "refused",
                 seq |-> 0
               ]]
            /\ writerLock' = IF writerLock = w THEN 0 ELSE writerLock
            /\ pc' = [pc EXCEPT ![w] = "done"]
            /\ UNCHANGED <<dbTasks, dbGen, cmd, txTasks, txGen,
                           pendingTask, pendingEntry, refusal>>
          ELSE
            (* Refusal thrown: Tx 1 rolls back cleanly, lock released before Tx 2 *)
            /\ refusal' = [refusal EXCEPT ![w] = [
                 reason |-> reason,
                 txGen |-> txGen[w],
                 callerGen |-> c.callerGen,
                 fromVersion |->
                   IF c.callerGen # txGen[w] \/ ~c.authOk \/ c.kind = "create"
                   THEN 0 ELSE c.expectedVersion
               ]]
            /\ writerLock' = IF writerLock = w THEN 0 ELSE writerLock
            /\ pc' = [pc EXCEPT ![w] = "tx2_wait"]
            /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, cmd, txTasks, txGen,
                           pendingTask, pendingEntry, result>>
        ELSE
          IF isPrev THEN
            (* DeleteTask dry_run preview returns Preview without logging or mutating *)
            /\ IF PreviewLogsOpLog THEN
                 dbOpLog' = Append(dbOpLog, [
                   writer |-> w,
                   task |-> c.task,
                   kind |-> c.kind,
                   outcome |-> "rejected",
                   reason |-> "none",
                   expectedVersion |-> c.expectedVersion,
                   fromVersion |-> cur.version,
                   toVersion |-> 0,
                   content |-> 0,
                   afterDeleted |-> FALSE,
                   callerGen |-> c.callerGen,
                   txGen |-> txGen[w],
                   recordedGen |-> dbGen,
                   isPreview |-> TRUE
                 ])
               ELSE UNCHANGED dbOpLog
            /\ result' = [result EXCEPT ![w] = [kind |-> "preview", seq |-> 0]]
            /\ writerLock' = IF writerLock = w THEN 0 ELSE writerLock
            /\ pc' = [pc EXCEPT ![w] = "done"]
            /\ UNCHANGED <<dbTasks, dbGen, cmd, txTasks, txGen,
                           pendingTask, pendingEntry, refusal>>
          ELSE
            /\ nextVer <= MaxVersion
            /\ pendingTask' = [pendingTask EXCEPT ![w] = [
                 exists |-> TRUE,
                 version |-> nextVer,
                 content |-> w,
                 deleted |-> (c.kind = "delete")
               ]]
            /\ pendingEntry' = [pendingEntry EXCEPT ![w] = [
                 writer |-> w,
                 task |-> c.task,
                 kind |-> c.kind,
                 outcome |-> "committed",
                 reason |-> "none",
                 expectedVersion |-> c.expectedVersion,
                 fromVersion |-> IF c.kind = "create" THEN 0 ELSE cur.version,
                 toVersion |-> nextVer,
                 content |-> w,
                 afterDeleted |-> (c.kind = "delete"),
                 callerGen |-> c.callerGen,
                 txGen |-> txGen[w],
                 recordedGen |-> txGen[w],
                 isPreview |-> FALSE
               ]]
            /\ pc' = [pc EXCEPT ![w] = "tx1_record"]
            /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, writerLock, cmd, txTasks, txGen,
                           refusal, result>>

Tx1Record(w) ==
  /\ pc[w] = "tx1_record"
  /\ dbOpLog' = IF AtomicWriteTx THEN dbOpLog ELSE Append(dbOpLog, pendingEntry[w])
  /\ pc' = [pc EXCEPT ![w] = "tx1_project"]
  /\ UNCHANGED <<dbTasks, dbGen, writerLock, cmd, txTasks, txGen,
                 pendingTask, pendingEntry, refusal, result>>

Tx1Project(w) ==
  /\ pc[w] = "tx1_project"
  /\ pc' = [pc EXCEPT ![w] = "tx1_commit"]
  /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, writerLock, cmd, txTasks, txGen,
                 pendingTask, pendingEntry, refusal, result>>

Tx1Commit(w) ==
  /\ pc[w] = "tx1_commit"
  /\ dbTasks' = [dbTasks EXCEPT ![cmd[w].task] = pendingTask[w]]
  /\ dbOpLog' = IF AtomicWriteTx
                THEN Append(dbOpLog, [pendingEntry[w] EXCEPT !.recordedGen = dbGen])
                ELSE dbOpLog
  /\ result' = [result EXCEPT ![w] = [kind |-> "committed", seq |-> Len(dbOpLog')]]
  /\ writerLock' = IF writerLock = w THEN 0 ELSE writerLock
  /\ pc' = [pc EXCEPT ![w] = "done"]
  /\ UNCHANGED <<dbGen, cmd, txTasks, txGen, pendingTask, pendingEntry, refusal>>

Tx2Begin(w) ==
  /\ pc[w] = "tx2_wait"
  /\ (UseWriterLock => writerLock = 0)
  /\ IF CheckGenerationInTx2 /\ dbGen # refusal[w].txGen THEN
       (* append.ts:315-316 throws before record() when generation changed *)
       /\ result' = [result EXCEPT ![w] = [kind |-> "failed_refusal", seq |-> 0]]
       /\ pc' = [pc EXCEPT ![w] = "done"]
       /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, writerLock, cmd, txTasks, txGen,
                      pendingTask, pendingEntry, refusal>>
     ELSE
       /\ writerLock' = IF UseWriterLock THEN w ELSE writerLock
       /\ pc' = [pc EXCEPT ![w] = "tx2_commit"]
       /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, cmd, txTasks, txGen,
                      pendingTask, pendingEntry, refusal, result>>

Tx2Commit(w) ==
  /\ pc[w] = "tx2_commit"
  /\ LET c == cmd[w]
         r == refusal[w]
         entry == [
           writer |-> w,
           task |-> c.task,
           kind |-> c.kind,
           outcome |-> "rejected",
           reason |-> r.reason,
           expectedVersion |-> c.expectedVersion,
           fromVersion |-> r.fromVersion,
           toVersion |-> 0,
           content |-> 0,
           afterDeleted |-> FALSE,
           callerGen |-> r.callerGen,
           txGen |-> r.txGen,
           recordedGen |-> dbGen,
           isPreview |-> FALSE
         ]
     IN
     /\ dbOpLog' = Append(dbOpLog, entry)
     /\ result' = [result EXCEPT ![w] = [
          kind |-> IF r.reason = "conflict" THEN "conflict" ELSE "refused",
          seq |-> Len(dbOpLog')
        ]]
     /\ writerLock' = IF writerLock = w THEN 0 ELSE writerLock
     /\ pc' = [pc EXCEPT ![w] = "done"]
     /\ UNCHANGED <<dbTasks, dbGen, cmd, txTasks, txGen,
                    pendingTask, pendingEntry, refusal>>

Crash(w) ==
  /\ AllowCrash
  /\ pc[w] \in {
       "tx1_resolve", "tx1_record", "tx1_project", "tx1_commit",
       "tx2_wait", "tx2_commit"
     }
  /\ writerLock' = IF writerLock = w THEN 0 ELSE writerLock
  /\ result' = [result EXCEPT ![w] = [kind |-> "crashed", seq |-> 0]]
  /\ pc' = [pc EXCEPT ![w] = "done"]
  /\ UNCHANGED <<dbTasks, dbOpLog, dbGen, cmd, txTasks, txGen,
                 pendingTask, pendingEntry, refusal>>

Next ==
  BumpGeneration
  \/ \E w \in Writers :
       Propose(w) \/ Tx1Begin(w) \/ Tx1Resolve(w)
       \/ Tx1Record(w) \/ Tx1Project(w) \/ Tx1Commit(w)
       \/ Tx2Begin(w) \/ Tx2Commit(w) \/ Crash(w)

Spec == Init /\ [][Next]_vars

(* ---------- Replay & Invariants ---------- *)

CommittedFor(t) ==
  SelectSeq(dbOpLog, LAMBDA e : e.task = t /\ e.outcome = "committed")

ReplayTask(t) ==
  LET entries == CommittedFor(t) IN
  IF Len(entries) = 0
  THEN InitialTask(t)
  ELSE LET last == entries[Len(entries)] IN
       [exists |-> TRUE, version |-> last.toVersion,
        content |-> last.content, deleted |-> last.afterDeleted]

TypeOK ==
  /\ dbTasks \in [Tasks -> TaskRecords]
  /\ dbOpLog \in Seq(LogEntries)
  /\ dbGen \in 1..MaxGen
  /\ writerLock \in {0} \cup Writers
  /\ pc \in [Writers -> PCs]
  /\ cmd \in [Writers -> CmdRecords]
  /\ txTasks \in [Writers -> [Tasks -> TaskRecords]]
  /\ txGen \in [Writers -> 1..MaxGen]
  /\ pendingTask \in [Writers -> TaskRecords]
  /\ pendingEntry \in [Writers -> LogEntries]
  /\ refusal \in [Writers -> RefusalRecords]
  /\ result \in [Writers -> ResultRecords]

AtomicCommitAndProjection ==
  /\ \A t \in Tasks : dbTasks[t] = ReplayTask(t)
  /\ \A w \in Writers :
       result[w].kind = "committed" =>
         /\ result[w].seq \in 1..Len(dbOpLog)
         /\ dbOpLog[result[w].seq].writer = w
         /\ dbOpLog[result[w].seq].outcome = "committed"
         /\ dbOpLog[result[w].seq].toVersion = dbTasks[cmd[w].task].version \/
            \E j \in (result[w].seq + 1)..Len(dbOpLog) :
              dbOpLog[j].task = cmd[w].task /\ dbOpLog[j].outcome = "committed"

VersionMonotonicityAndCAS ==
  \A t \in Tasks :
    LET entries == CommittedFor(t) IN
    \A i \in 1..Len(entries) :
      LET e == entries[i]
          prev == IF i = 1 THEN InitialTask(t)
                  ELSE [exists |-> TRUE, version |-> entries[i-1].toVersion,
                        content |-> entries[i-1].content,
                        deleted |-> entries[i-1].afterDeleted]
      IN IF e.kind = "create" THEN
           /\ ~prev.exists
           /\ e.fromVersion = 0
           /\ e.toVersion = 1
         ELSE
           /\ e.kind \in {"edit", "delete"}
           /\ prev.exists
           /\ ~prev.deleted
           /\ e.expectedVersion = prev.version
           /\ e.fromVersion = prev.version
           /\ e.toVersion = prev.version + 1

NoPartialWriteOnRefusalOrCrash ==
  \A w \in Writers :
    (pc[w] \in {"tx1_resolve", "tx1_record", "tx1_project", "tx1_commit", "tx2_wait", "tx2_commit"}
     \/ result[w].kind \in {"crashed", "refused", "conflict", "preview", "failed_refusal"})
    => \A i \in 1..Len(dbOpLog) : ~(dbOpLog[i].writer = w /\ dbOpLog[i].outcome = "committed")

GenerationSafety ==
  \A i \in 1..Len(dbOpLog) :
    LET e == dbOpLog[i] IN
    /\ e.recordedGen <= dbGen
    /\ e.outcome = "committed" =>
         /\ e.callerGen = e.txGen
         /\ e.txGen = e.recordedGen
    /\ e.outcome = "rejected" =>
         /\ e.recordedGen = e.txGen
         /\ (e.reason = "stale_generation" => e.callerGen # e.txGen)

RefusalAuditCompleteness ==
  /\ \A i \in 1..Len(dbOpLog) : ~dbOpLog[i].isPreview
  /\ \A w \in Writers :
       /\ (result[w].kind = "preview" \/ (cmd[w].kind = "delete_preview" /\ pc[w] = "done")) =>
            /\ result[w].seq = 0
            /\ \A i \in 1..Len(dbOpLog) : dbOpLog[i].writer # w
       /\ result[w].kind = "failed_refusal" =>
            /\ result[w].seq = 0
            /\ \A i \in 1..Len(dbOpLog) : dbOpLog[i].writer # w
       /\ (result[w].kind \in {"conflict", "refused"} /\ cmd[w].kind # "delete_preview") =>
            /\ result[w].seq \in 1..Len(dbOpLog)
            /\ dbOpLog[result[w].seq].writer = w
            /\ dbOpLog[result[w].seq].outcome = "rejected"
            /\ dbOpLog[result[w].seq].toVersion = 0
            /\ (result[w].kind = "conflict" <=> dbOpLog[result[w].seq].reason = "conflict")

=============================================================================
