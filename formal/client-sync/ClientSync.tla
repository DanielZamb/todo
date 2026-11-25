---------------------------- MODULE ClientSync ----------------------------
EXTENDS Integers, Sequences, FiniteSets, TLC

CONSTANTS
  Profiles,
  Dbs,
  Creds,
  IntentIds,
  MaxEpoch,
  MaxGen,
  MaxSeq,
  MaxDisruptions

VARIABLES
  serverGen,
  serverSeq,
  profileAlive,
  credValid,
  disruptions,
  activeEpoch,
  nextEpoch,
  pendingReconnect,
  credRejected,
  sync,
  stalePrepare,
  queryCut,
  nextIntent,
  intents,
  staleEpochPublished,
  monotonicViolated,
  patchWithoutBootstrap,
  staleScopeCommitted,
  staleQueryPublished

vars == <<
  serverGen,
  serverSeq,
  profileAlive,
  credValid,
  disruptions,
  activeEpoch,
  nextEpoch,
  pendingReconnect,
  credRejected,
  sync,
  stalePrepare,
  queryCut,
  nextIntent,
  intents,
  staleEpochPublished,
  monotonicViolated,
  patchWithoutBootstrap,
  staleScopeCommitted,
  staleQueryPublished
>>

NoProfile == "none"
NoDb == "none"
NoCred == "none"
NoSnap == [profile |-> NoProfile, gen |-> 0, seq |-> 0]
NoPos == [gen |-> 0, seq |-> 0]
NoCut == [db |-> NoDb, actualDb |-> NoDb, profile |-> NoProfile, gen |-> 0, seq |-> 0]

ProfilesOpt == Profiles \cup {NoProfile}
DbsOpt == Dbs \cup {NoDb}
CredsOpt == Creds \cup {NoCred}
Epochs == 0..MaxEpoch
Gens == 1..MaxGen
Seqs == 0..MaxSeq

SnapType == [profile: ProfilesOpt, gen: 0..MaxGen, seq: Seqs]
PosType == [gen: 0..MaxGen, seq: Seqs]
CutType == [db: DbsOpt, actualDb: DbsOpt, profile: ProfilesOpt, gen: 0..MaxGen, seq: Seqs]

Phases == {
  "idle",
  "hydrating_initial",
  "connecting",
  "streaming",
  "preparing_bootstrap",
  "preparing_patch",
  "selecting_profile",
  "backoff",
  "failed"
}
ConnStates == {"connected", "reconnecting", "offline"}
IntentStatuses == {
  "unused",
  "sending",
  "confirmed",
  "settled",
  "unchanged",
  "refused",
  "failed",
  "unknown",
  "stale_scope"
}
TerminalOutcomes == {"settled", "unchanged", "refused", "failed", "unknown", "stale_scope"}

IdleSync == [
  epoch |-> 0,
  actualDb |-> NoDb,
  declDb |-> NoDb,
  cred |-> NoCred,
  profile |-> NoProfile,
  scopeOpen |-> FALSE,
  phase |-> "idle",
  isReconnect |-> FALSE,
  scopeChanged |-> FALSE,
  probing |-> FALSE,
  connState |-> "connected",
  snap |-> NoSnap,
  prepSnap |-> NoSnap,
  hasBootstrapped |-> FALSE,
  transferring |-> FALSE
]

NoReconnect == [
  active |-> FALSE,
  superseded |-> FALSE,
  srcEpoch |-> 0,
  srcActualDb |-> NoDb,
  srcDeclDb |-> NoDb,
  srcCred |-> NoCred,
  srcProfile |-> NoProfile,
  dstActualDb |-> NoDb,
  dstDeclDb |-> NoDb,
  dstCred |-> NoCred,
  dstProfile |-> NoProfile
]

UnusedIntent == [
  status |-> "unused",
  ownerEpoch |-> 0,
  scopeLive |-> FALSE,
  originDb |-> NoDb,
  originActualDb |-> NoDb,
  originCred |-> NoCred,
  originProfile |-> NoProfile,
  pos |-> NoPos,
  carried |-> FALSE,
  settledCut |-> NoCut
]

OtherDb(d) == IF d = "db1" THEN "db2" ELSE "db1"
OtherCred(c) == IF c = "c1" THEN "c2" ELSE "c1"
OtherProfile(p) == IF p = "work" THEN "home" ELSE "work"

PreparePhases == {"hydrating_initial", "preparing_bootstrap", "preparing_patch", "selecting_profile"}

TerminalIntent(outcome) == [UnusedIntent EXCEPT !.status = outcome]

SettledIntent(oDb, oActDb, oProf, p, declDb, actualDb, cut) == [
  status |-> "settled",
  ownerEpoch |-> 0,
  scopeLive |-> FALSE,
  originDb |-> oDb,
  originActualDb |-> oActDb,
  originCred |-> NoCred,
  originProfile |-> oProf,
  pos |-> p,
  carried |-> FALSE,
  settledCut |-> [
    db |-> declDb,
    actualDb |-> actualDb,
    profile |-> cut.profile,
    gen |-> cut.gen,
    seq |-> cut.seq
  ]
]

(* ---- Production-mapped guard helpers ---- *)

(* packages/client-core/src/intents.ts:337-341 *)
Covers(through, pos) == through.gen = pos.gen /\ through.seq >= pos.seq

(* packages/client-core/src/client.ts:144-147 *)
PreserveCarry(srcDeclDb, dstDeclDb, srcCred, dstCred, srcProf, dstProf) ==
  dstDeclDb /= NoDb /\ dstDeclDb = srcDeclDb /\ dstCred = srcCred /\ dstProf = srcProf

(* packages/client-core/src/profile-store.ts:88-93 *)
ApplyPatchMatch(before, pProf, pPred, pGen) ==
  before /= NoSnap /\ pPred = before /\ pProf = before.profile /\ pGen = before.gen

(* packages/client-core/src/client.ts:207-211 *)
ScopeCanCommit(i) ==
  /\ activeEpoch /= 0
  /\ intents[i].ownerEpoch = activeEpoch
  /\ sync.epoch = activeEpoch
  /\ sync.scopeOpen
  /\ intents[i].scopeLive

(* packages/client-core/src/intents.ts:200-214 *)
AdvanceIntents(ints, e, cut, isBootstrap, declDb, actualDb) ==
  [i \in IntentIds |->
    LET it == ints[i] IN
    IF it.ownerEpoch = e /\ it.status \in {"sending", "confirmed"} THEN
      IF it.pos /= NoPos /\ Covers(cut, it.pos) THEN
        SettledIntent(it.originDb, it.originActualDb, it.originProfile, it.pos, declDb, actualDb, cut)
      ELSE IF isBootstrap /\ (it.pos = NoPos \/ it.pos.gen /= cut.gen) THEN
        TerminalIntent("unknown")
      ELSE
        it
    ELSE
      it
  ]

(* packages/client-core/src/intents.ts:215-226 *)
ClearIntents(ints, e, reason, isTransferring) ==
  [i \in IntentIds |->
    LET it == ints[i]
        isCarried == it.pos /= NoPos /\ (isTransferring \/ it.carried)
    IN
    IF it.ownerEpoch = e /\ it.status \in {"sending", "confirmed"} THEN
      TerminalIntent(IF reason = "unknown" \/ isCarried THEN "unknown" ELSE "stale_scope")
    ELSE
      it
  ]

(* profile-sync.ts:251 replacing scope = open(scope.profile) closes prior inner scope *)
CloseScopeIntents(ints, e) ==
  [i \in IntentIds |->
    LET it == ints[i] IN
    IF it.ownerEpoch = e /\ it.status \in {"sending", "confirmed"} THEN
      [it EXCEPT !.scopeLive = FALSE]
    ELSE
      it
  ]

AbortSendingToUnknown(ints, e) ==
  [i \in IntentIds |->
    LET it == ints[i] IN
    IF it.ownerEpoch = e /\ it.status = "sending" THEN
      TerminalIntent("unknown")
    ELSE
      it
  ]

ResolveRemainingToUnknown(ints, e) ==
  [i \in IntentIds |->
    LET it == ints[i] IN
    IF it.ownerEpoch = e /\ it.status \in {"sending", "confirmed"} THEN
      TerminalIntent("unknown")
    ELSE
      it
  ]

TransferConfirmed(ints, srcE, dstE) ==
  [i \in IntentIds |->
    LET it == ints[i] IN
    IF it.ownerEpoch = srcE /\ it.status = "confirmed" THEN
      [it EXCEPT
        !.ownerEpoch = dstE,
        !.scopeLive = FALSE,
        !.carried = TRUE
      ]
    ELSE IF it.ownerEpoch = srcE /\ it.status = "sending" THEN
      TerminalIntent("unknown")
    ELSE
      it
  ]

NewSync(e, aDb, dDb, cr, pr) == [
  epoch |-> e,
  actualDb |-> aDb,
  declDb |-> dDb,
  cred |-> cr,
  profile |-> pr,
  scopeOpen |-> TRUE,
  phase |-> "connecting",
  isReconnect |-> FALSE,
  scopeChanged |-> FALSE,
  probing |-> FALSE,
  connState |-> "connected",
  snap |-> NoSnap,
  prepSnap |-> NoSnap,
  hasBootstrapped |-> FALSE,
  transferring |-> FALSE
]

(* ---- Initial state ---- *)
Init ==
  /\ serverGen = [d \in Dbs |-> 1]
  /\ serverSeq = [dp \in Dbs \X Profiles |-> 0]
  /\ profileAlive = [dp \in Dbs \X Profiles |-> TRUE]
  /\ credValid = [c \in Creds |-> TRUE]
  /\ disruptions = 0
  /\ activeEpoch = 0
  /\ nextEpoch = 1
  /\ pendingReconnect = NoReconnect
  /\ credRejected = FALSE
  /\ sync = IdleSync
  /\ stalePrepare = FALSE
  /\ queryCut = NoSnap
  /\ nextIntent = 1
  /\ intents = [i \in IntentIds |-> UnusedIntent]
  /\ staleEpochPublished = FALSE
  /\ monotonicViolated = FALSE
  /\ patchWithoutBootstrap = FALSE
  /\ staleScopeCommitted = FALSE
  /\ staleQueryPublished = FALSE

(* ---- Epoch & Client Lifecycle Actions (client.ts) ---- *)

(* client.ts:66-71, 105-157; profile-sync.ts:146-169 *)
StartInitialSync(initMode) ==
  /\ activeEpoch = 0
  /\ nextEpoch = 1
  /\ initMode \in {"none", "matching"}
  /\ LET e == nextEpoch
         baseSync == NewSync(e, "db1", "db1", "c1", "work")
         initCut == [profile |-> "work", gen |-> serverGen["db1"], seq |-> serverSeq["db1", "work"]]
     IN
     /\ activeEpoch' = e
     /\ nextEpoch' = nextEpoch + 1
     /\ IF initMode = "matching" THEN
          sync' = [baseSync EXCEPT !.phase = "hydrating_initial", !.prepSnap = initCut]
        ELSE
          sync' = baseSync
     /\ queryCut' = NoSnap
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               pendingReconnect, credRejected, stalePrepare, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:153-169 *)
FinishInitialHydration ==
  /\ activeEpoch > 0
  /\ sync.phase = "hydrating_initial"
  /\ LET cut == sync.prepSnap IN
     /\ intents' = AdvanceIntents(intents, sync.epoch, cut, TRUE, sync.declDb, sync.actualDb)
     /\ queryCut' = cut
     /\ sync' = [sync EXCEPT
          !.phase = "connecting",
          !.snap = cut,
          !.prepSnap = NoSnap,
          !.hasBootstrapped = TRUE
        ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* client.ts:41-48, 105-157; profile-sync.ts:89-98 *)
ActivateSwitchEpoch(dstActualDb, dstDeclDb, dstCred, dstProfile) ==
  /\ activeEpoch > 0
  /\ nextEpoch <= MaxEpoch
  /\ (sync.snap /= NoSnap \/ sync.phase \in PreparePhases \/ pendingReconnect.active)
  /\ LET targets ==
       { <<sync.actualDb, sync.declDb, sync.cred, OtherProfile(sync.profile)>>,
         <<sync.actualDb, sync.declDb, OtherCred(sync.cred), sync.profile>> } \cup
       (IF pendingReconnect.active
        THEN { <<sync.actualDb, sync.declDb, sync.cred, sync.profile>> }
        ELSE {})
     IN <<dstActualDb, dstDeclDb, dstCred, dstProfile>> \in targets
  /\ LET oldE == activeEpoch
         newE == nextEpoch
     IN
     /\ intents' = ClearIntents(intents, oldE, "stale_scope", sync.transferring)
     /\ activeEpoch' = newE
     /\ nextEpoch' = nextEpoch + 1
     /\ pendingReconnect' = IF pendingReconnect.active
                              THEN [pendingReconnect EXCEPT !.superseded = TRUE]
                              ELSE pendingReconnect
     /\ stalePrepare' = (stalePrepare \/ sync.phase \in PreparePhases)
     /\ queryCut' = NoSnap
     /\ sync' = NewSync(newE, dstActualDb, dstDeclDb, dstCred, dstProfile)
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               credRejected, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* client.ts:50-59; profile-sync.ts:89-98 *)
SignOut ==
  /\ activeEpoch > 0
  /\ intents' = ClearIntents(intents, activeEpoch, "stale_scope", sync.transferring)
  /\ activeEpoch' = 0
  /\ pendingReconnect' = IF pendingReconnect.active
                           THEN [pendingReconnect EXCEPT !.superseded = TRUE]
                           ELSE pendingReconnect
  /\ stalePrepare' = (stalePrepare \/ sync.phase \in PreparePhases)
  /\ queryCut' = NoSnap
  /\ sync' = IdleSync
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               nextEpoch, credRejected, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* client.ts:72-89; intents.ts:227-234 *)
StartReconnect(dstActualDb, dstDeclDb, dstCred, dstProfile) ==
  /\ activeEpoch > 0
  /\ nextEpoch <= MaxEpoch
  /\ ~pendingReconnect.active
  /\ ~sync.transferring
  /\ sync.phase /= "idle"
  /\ (sync.snap /= NoSnap \/ \E i \in IntentIds : intents[i].status \in {"sending", "confirmed"})
  /\ LET hasConfirmed == \E i \in IntentIds : intents[i].ownerEpoch = sync.epoch /\ intents[i].status = "confirmed"
         targets ==
           IF hasConfirmed THEN {
             <<sync.actualDb, sync.declDb, sync.cred, sync.profile>>,
             <<sync.actualDb, NoDb, sync.cred, sync.profile>>,
             <<OtherDb(sync.actualDb), OtherDb(sync.actualDb), sync.cred, sync.profile>>,
             <<sync.actualDb, sync.declDb, OtherCred(sync.cred), sync.profile>>,
             <<sync.actualDb, sync.declDb, sync.cred, OtherProfile(sync.profile)>>
           } ELSE {
             <<sync.actualDb, sync.declDb, sync.cred, sync.profile>>
           }
     IN <<dstActualDb, dstDeclDb, dstCred, dstProfile>> \in targets
  /\ sync' = [sync EXCEPT !.transferring = TRUE]
  /\ intents' = AbortSendingToUnknown(intents, sync.epoch)
  /\ pendingReconnect' = [
       active |-> TRUE,
       superseded |-> FALSE,
       srcEpoch |-> sync.epoch,
       srcActualDb |-> sync.actualDb,
       srcDeclDb |-> sync.declDb,
       srcCred |-> sync.cred,
       srcProfile |-> sync.profile,
       dstActualDb |-> dstActualDb,
       dstDeclDb |-> dstDeclDb,
       dstCred |-> dstCred,
       dstProfile |-> dstProfile
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, credRejected, stalePrepare,
               queryCut, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* client.ts:90-101, 141-155; intents.ts:235-266, 388-390 *)
FinishReconnect ==
  /\ pendingReconnect.active
  /\ LET pr == pendingReconnect
         preserve == PreserveCarry(
           pr.srcDeclDb, pr.dstDeclDb,
           pr.srcCred, pr.dstCred,
           pr.srcProfile, pr.dstProfile
         )
         newE == nextEpoch
     IN
     /\ IF preserve /\ ~pr.superseded /\ newE <= MaxEpoch THEN
          /\ intents' = TransferConfirmed(intents, pr.srcEpoch, newE)
          /\ activeEpoch' = newE
          /\ nextEpoch' = nextEpoch + 1
          /\ stalePrepare' = (stalePrepare \/ (activeEpoch = pr.srcEpoch /\ sync.phase \in PreparePhases))
          /\ queryCut' = NoSnap
          /\ sync' = NewSync(newE, pr.dstActualDb, pr.dstDeclDb, pr.dstCred, pr.dstProfile)
        ELSE IF ~preserve /\ ~pr.superseded /\ newE <= MaxEpoch THEN
          /\ intents' = ResolveRemainingToUnknown(intents, pr.srcEpoch)
          /\ activeEpoch' = newE
          /\ nextEpoch' = nextEpoch + 1
          /\ stalePrepare' = (stalePrepare \/ (activeEpoch = pr.srcEpoch /\ sync.phase \in PreparePhases))
          /\ queryCut' = NoSnap
          /\ sync' = NewSync(newE, pr.dstActualDb, pr.dstDeclDb, pr.dstCred, pr.dstProfile)
        ELSE
          (* Superseded or out of epoch budget: retire confirmations and leave current active epoch *)
          /\ intents' = ResolveRemainingToUnknown(intents, pr.srcEpoch)
          /\ UNCHANGED <<activeEpoch, nextEpoch, stalePrepare, queryCut, sync>>
     /\ pendingReconnect' = NoReconnect
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               credRejected, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:196-199, 231-234, 294 *)
StalePrepareDeliver ==
  /\ stalePrepare
  /\ stalePrepare' = FALSE
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               sync, queryCut, nextIntent,
               intents, staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* ---- Sync Stream, Bootstrap, Patch, Reset, 404 Reselection (profile-sync.ts, profile-store.ts, patch-feed.ts) ---- *)

(* profile-sync.ts:171-180; patch-feed.ts:61-116 *)
ConnectStreamSuccess ==
  /\ activeEpoch > 0
  /\ sync.phase \in {"connecting", "backoff"}
  /\ credValid[sync.cred]
  /\ profileAlive[sync.actualDb, sync.profile]
  /\ sync' = [sync EXCEPT
       !.phase = "streaming",
       !.probing = sync.scopeChanged
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:184-195 *)
ReceiveBootstrap(bSeq) ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ sync.snap = NoSnap
  /\ credValid[sync.cred]
  /\ profileAlive[sync.actualDb, sync.profile]
  /\ bSeq \in IF \E i \in IntentIds : intents[i].status = "confirmed"
                THEN {0, serverSeq[sync.actualDb, sync.profile]}
                ELSE {serverSeq[sync.actualDb, sync.profile]}
  /\ queryCut' = NoSnap
  /\ sync' = [sync EXCEPT
       !.phase = "preparing_bootstrap",
       !.prepSnap = [
         profile |-> sync.profile,
         gen |-> serverGen[sync.actualDb],
         seq |-> bSeq
       ]
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:196-208 *)
FinishPrepareBootstrap ==
  /\ activeEpoch > 0
  /\ sync.phase = "preparing_bootstrap"
  /\ LET cut == sync.prepSnap IN
     /\ intents' = AdvanceIntents(intents, sync.epoch, cut, TRUE, sync.declDb, sync.actualDb)
     /\ queryCut' = cut
     /\ sync' = [sync EXCEPT
          !.phase = "streaming",
          !.connState = "connected",
          !.snap = cut,
          !.prepSnap = NoSnap,
          !.hasBootstrapped = TRUE,
          !.probing = FALSE,
          !.scopeChanged = FALSE
        ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:210-230; profile-store.ts:84-138 *)
ReceivePatch ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ sync.snap /= NoSnap
  /\ credValid[sync.cred]
  /\ profileAlive[sync.actualDb, sync.profile]
  /\ sync.snap.gen = serverGen[sync.actualDb]
  /\ sync.snap.seq < serverSeq[sync.actualDb, sync.profile]
  /\ ApplyPatchMatch(sync.snap, sync.profile, sync.snap, serverGen[sync.actualDb])
  /\ LET nextSeq == sync.snap.seq + 1
         nextCut == [profile |-> sync.profile, gen |-> sync.snap.gen, seq |-> nextSeq]
     IN
     /\ queryCut' = NoSnap
     /\ sync' = [sync EXCEPT
          !.phase = "preparing_patch",
          !.prepSnap = nextCut
        ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:231-240 *)
FinishPreparePatch ==
  /\ activeEpoch > 0
  /\ sync.phase = "preparing_patch"
  /\ LET cut == sync.prepSnap IN
     /\ intents' = AdvanceIntents(intents, sync.epoch, cut, FALSE, sync.declDb, sync.actualDb)
     /\ queryCut' = cut
     /\ sync' = [sync EXCEPT
          !.phase = "streaming",
          !.connState = "connected",
          !.snap = cut,
          !.prepSnap = NoSnap
        ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:220-224; profile-store.ts:88-93 *)
ReceiveGapPatch ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ sync.snap /= NoSnap
  /\ disruptions < MaxDisruptions
  /\ ~ApplyPatchMatch(sync.snap, sync.profile, NoSnap, sync.snap.gen)
  /\ disruptions' = disruptions + 1
  /\ sync' = [sync EXCEPT !.phase = "connecting", !.isReconnect = TRUE]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, stalePrepare,
               queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:213-214, 108-116 *)
ReceivePatchWithoutBootstrap ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ sync.snap = NoSnap
  /\ intents' = ClearIntents(intents, sync.epoch, "unknown", sync.transferring)
  /\ queryCut' = NoSnap
  /\ sync' = [sync EXCEPT
       !.phase = "failed",
       !.connState = "offline",
       !.scopeOpen = FALSE,
       !.probing = FALSE
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, stalePrepare,
               nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:242-258 *)
ReceiveReset(reason, consumeDisruption) ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ \/ /\ ~consumeDisruption
        /\ \/ (reason = "generation_changed" /\ sync.snap /= NoSnap /\ sync.snap.gen /= serverGen[sync.actualDb])
           \/ (reason = "scope_changed" /\ ~profileAlive[sync.actualDb, sync.profile])
     \/ /\ consumeDisruption
        /\ disruptions < MaxDisruptions
        /\ sync.snap /= NoSnap
        /\ reason = "replay_expired"
  /\ disruptions' = IF consumeDisruption THEN disruptions + 1 ELSE disruptions
  /\ LET isScopeChanged == (reason = "scope_changed") IN
     /\ IF isScopeChanged THEN
          intents' = ClearIntents(intents, sync.epoch, "stale_scope", sync.transferring)
        ELSE
          intents' = CloseScopeIntents(intents, sync.epoch)
     /\ queryCut' = NoSnap
     /\ sync' = [sync EXCEPT
          !.phase = "connecting",
          !.snap = NoSnap,
          !.prepSnap = NoSnap,
          !.hasBootstrapped = FALSE,
          !.scopeChanged = isScopeChanged,
          !.probing = FALSE,
          !.isReconnect = TRUE
        ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, stalePrepare,
               nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

ReceiveRequiredReset ==
  \E r \in {"generation_changed", "scope_changed"} : ReceiveReset(r, FALSE)

ReceiveFaultReset ==
  ReceiveReset("replay_expired", TRUE)

(* profile-sync.ts:265-266 *)
StreamEOF ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ ~sync.probing
  /\ ~sync.scopeChanged
  /\ disruptions < MaxDisruptions
  /\ disruptions' = disruptions + 1
  /\ sync' = [sync EXCEPT
       !.phase = "connecting",
       !.isReconnect = TRUE,
       !.connState = IF sync.snap /= NoSnap THEN "reconnecting" ELSE sync.connState
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, stalePrepare,
               queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:261-264, 108-116 *)
ConnectProbingEOF ==
  /\ activeEpoch > 0
  /\ sync.phase \in {"connecting", "streaming"}
  /\ sync.scopeChanged
  /\ intents' = ClearIntents(intents, sync.epoch, "unknown", sync.transferring)
  /\ queryCut' = NoSnap
  /\ sync' = [sync EXCEPT
       !.phase = "failed",
       !.connState = "offline",
       !.scopeOpen = FALSE,
       !.probing = FALSE,
       !.scopeChanged = FALSE
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, stalePrepare,
               nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:265-266 when credential revoked mid-stream *)
StreamRevokedDrop ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ ~credValid[sync.cred]
  /\ ~sync.probing
  /\ ~sync.scopeChanged
  /\ sync' = [sync EXCEPT
       !.phase = "connecting",
       !.isReconnect = TRUE,
       !.connState = IF sync.snap /= NoSnap THEN "reconnecting" ELSE sync.connState
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:300-310 *)
ConnectServerRequired ==
  /\ activeEpoch > 0
  /\ sync.phase \in {"connecting", "streaming"}
  /\ ~sync.probing
  /\ ~sync.scopeChanged
  /\ disruptions < MaxDisruptions
  /\ disruptions' = disruptions + 1
  /\ sync' = [sync EXCEPT
       !.phase = "backoff",
       !.isReconnect = TRUE,
       !.connState = IF sync.snap /= NoSnap THEN "offline" ELSE sync.connState
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, stalePrepare,
               queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:269-280; client.ts:130-134 *)
ConnectAuthRejected ==
  /\ activeEpoch > 0
  /\ sync.phase \in {"connecting", "backoff"}
  /\ ~credValid[sync.cred]
  /\ IF sync.isReconnect THEN
       /\ intents' = ClearIntents(intents, activeEpoch, "stale_scope", sync.transferring)
       /\ activeEpoch' = 0
       /\ pendingReconnect' = IF pendingReconnect.active
                                THEN [pendingReconnect EXCEPT !.superseded = TRUE]
                                ELSE pendingReconnect
       /\ credRejected' = TRUE
       /\ queryCut' = NoSnap
       /\ sync' = IdleSync
     ELSE
       /\ intents' = ClearIntents(intents, sync.epoch, "unknown", sync.transferring)
       /\ queryCut' = NoSnap
       /\ sync' = [sync EXCEPT
            !.phase = "failed",
            !.connState = "offline",
            !.scopeOpen = FALSE,
            !.probing = FALSE,
            !.scopeChanged = FALSE
          ]
       /\ UNCHANGED <<activeEpoch, pendingReconnect, credRejected>>
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               nextEpoch, stalePrepare, nextIntent,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:281-304 *)
ConnectProfile404 ==
  /\ activeEpoch > 0
  /\ sync.phase \in {"connecting", "backoff"}
  /\ credValid[sync.cred]
  /\ ~profileAlive[sync.actualDb, sync.profile]
  /\ IF sync.scopeChanged THEN
       /\ sync' = [sync EXCEPT
            !.phase = "selecting_profile",
            !.scopeOpen = FALSE,
            !.probing = TRUE
          ]
       /\ UNCHANGED <<intents, queryCut>>
     ELSE
       /\ intents' = ClearIntents(intents, sync.epoch, "unknown", sync.transferring)
       /\ queryCut' = NoSnap
       /\ sync' = [sync EXCEPT
            !.phase = "failed",
            !.connState = "offline",
            !.scopeOpen = FALSE,
            !.probing = FALSE
          ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* profile-sync.ts:287-299 *)
FinishSelectAliveProfile ==
  /\ activeEpoch > 0
  /\ sync.phase = "selecting_profile"
  /\ \E nextProf \in Profiles :
       /\ nextProf /= sync.profile
       /\ profileAlive[sync.actualDb, nextProf]
       /\ sync' = [sync EXCEPT
            !.profile = nextProf,
            !.scopeOpen = TRUE,
            !.phase = "connecting",
            !.scopeChanged = FALSE,
            !.probing = FALSE,
            !.isReconnect = TRUE
          ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

FinishSelectAborted ==
  /\ activeEpoch > 0
  /\ sync.phase = "selecting_profile"
  /\ intents' = ClearIntents(intents, sync.epoch, "unknown", sync.transferring)
  /\ queryCut' = NoSnap
  /\ sync' = [sync EXCEPT
       !.phase = "failed",
       !.connState = "offline",
       !.scopeOpen = FALSE,
       !.probing = FALSE,
       !.scopeChanged = FALSE
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               stalePrepare, nextIntent, staleEpochPublished, monotonicViolated,
               patchWithoutBootstrap, staleScopeCommitted, staleQueryPublished>>

(* ---- Intents Actions (intents.ts) ---- *)

(* intents.ts:169-197 when admitted *)
SubmitIntent ==
  /\ activeEpoch > 0
  /\ nextIntent <= Cardinality(IntentIds)
  /\ sync.scopeOpen
  /\ sync.snap /= NoSnap
  /\ ~sync.transferring
  /\ ~sync.scopeChanged
  /\ ~sync.probing
  /\ LET id == nextIntent IN
     /\ intents' = [intents EXCEPT ![id] = [
          status |-> "sending",
          ownerEpoch |-> sync.epoch,
          scopeLive |-> TRUE,
          originDb |-> sync.declDb,
          originActualDb |-> sync.actualDb,
          originCred |-> sync.cred,
          originProfile |-> sync.profile,
          pos |-> NoPos,
          carried |-> FALSE,
          settledCut |-> NoCut
        ]]
     /\ nextIntent' = nextIntent + 1
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               sync, stalePrepare, queryCut, staleEpochPublished,
               monotonicViolated, patchWithoutBootstrap, staleScopeCommitted,
               staleQueryPublished>>

(* intents.ts:172-175, 194 when rejected by transferring or closed scope *)
SubmitIntentRejected ==
  /\ nextIntent <= Cardinality(IntentIds)
  /\ (activeEpoch = 0 \/ ~sync.scopeOpen \/ sync.transferring)
  /\ \A j \in IntentIds : intents[j].status /= "stale_scope"
  /\ LET id == nextIntent IN
     /\ intents' = [intents EXCEPT ![id] = TerminalIntent("stale_scope")]
     /\ nextIntent' = nextIntent + 1
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               sync, stalePrepare, queryCut, staleEpochPublished,
               monotonicViolated, patchWithoutBootstrap, staleScopeCommitted,
               staleQueryPublished>>

(* intents.ts:274-333: write accepted on server, either already covered or awaiting patch *)
WriteReplyAccepted(i) ==
  /\ intents[i].status = "sending"
  /\ ScopeCanCommit(i)
  /\ credValid[sync.cred]
  /\ profileAlive[sync.actualDb, sync.profile]
  /\ serverSeq[sync.actualDb, sync.profile] < MaxSeq
  /\ LET g == serverGen[sync.actualDb]
         s == serverSeq[sync.actualDb, sync.profile] + 1
         p == [gen |-> g, seq |-> s]
         it == intents[i]
     IN
     /\ serverSeq' = [serverSeq EXCEPT ![<<sync.actualDb, sync.profile>>] = s]
     /\ IF sync.snap /= NoSnap /\ Covers(sync.snap, p) THEN
          intents' = [intents EXCEPT ![i] =
            SettledIntent(it.originDb, it.originActualDb, it.originProfile, p, sync.declDb, sync.actualDb, sync.snap)
          ]
        ELSE
          intents' = [intents EXCEPT ![i] = [@ EXCEPT !.status = "confirmed", !.pos = p]]
  /\ UNCHANGED <<serverGen, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, sync,
               stalePrepare, queryCut, nextIntent, staleEpochPublished,
               monotonicViolated, patchWithoutBootstrap, staleScopeCommitted,
               staleQueryPublished>>

(* intents.ts:317-319: patch arrived before HTTP reply *)
WriteReplyAlreadyApplied(i) ==
  /\ intents[i].status = "sending"
  /\ ScopeCanCommit(i)
  /\ sync.snap /= NoSnap
  /\ sync.snap.seq > 0
  /\ LET p == [gen |-> sync.snap.gen, seq |-> sync.snap.seq]
         it == intents[i]
     IN
     intents' = [intents EXCEPT ![i] =
       SettledIntent(it.originDb, it.originActualDb, it.originProfile, p, sync.declDb, sync.actualDb, sync.snap)
     ]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               sync, stalePrepare, queryCut, nextIntent, staleEpochPublished,
               monotonicViolated, patchWithoutBootstrap, staleScopeCommitted,
               staleQueryPublished>>

(* intents.ts:293-309, 392-420 *)
WriteReplyOutcome(i, outcome) ==
  /\ intents[i].status = "sending"
  /\ ScopeCanCommit(i)
  /\ outcome \in {"unchanged", "refused"}
  /\ intents' = [intents EXCEPT ![i] = TerminalIntent(outcome)]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected,
               sync, stalePrepare, queryCut, nextIntent, staleEpochPublished,
               monotonicViolated, patchWithoutBootstrap, staleScopeCommitted,
               staleQueryPublished>>

(* ---- Server World Actions ---- *)

ServerRemoteMutation ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ sync.snap /= NoSnap
  /\ profileAlive[sync.actualDb, sync.profile]
  /\ serverSeq[sync.actualDb, sync.profile] < MaxSeq
  /\ serverSeq' = [serverSeq EXCEPT ![<<sync.actualDb, sync.profile>>] = @ + 1]
  /\ UNCHANGED <<serverGen, profileAlive, credValid, disruptions,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, sync,
               stalePrepare, queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

ServerRestore ==
  /\ activeEpoch > 0
  /\ sync.phase = "streaming"
  /\ sync.snap /= NoSnap
  /\ disruptions < MaxDisruptions
  /\ serverGen[sync.actualDb] < MaxGen
  /\ disruptions' = disruptions + 1
  /\ serverGen' = [serverGen EXCEPT ![sync.actualDb] = @ + 1]
  /\ serverSeq' = [dp \in Dbs \X Profiles |->
       IF dp[1] = sync.actualDb THEN 1 ELSE serverSeq[dp]]
  /\ UNCHANGED <<profileAlive, credValid,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, sync,
               stalePrepare, queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

ServerDeleteProfile ==
  /\ activeEpoch > 0
  /\ sync.phase \in {"connecting", "streaming"}
  /\ sync.snap /= NoSnap
  /\ ~sync.scopeChanged
  /\ disruptions < MaxDisruptions
  /\ profileAlive[sync.actualDb, sync.profile]
  /\ \E other \in Profiles : other /= sync.profile /\ profileAlive[sync.actualDb, other]
  /\ disruptions' = disruptions + 1
  /\ profileAlive' = [profileAlive EXCEPT ![<<sync.actualDb, sync.profile>>] = FALSE]
  /\ UNCHANGED <<serverGen, serverSeq, credValid,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, sync,
               stalePrepare, queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

ServerRevokeCredential ==
  /\ activeEpoch > 0
  /\ sync.phase \in {"connecting", "streaming"}
  /\ disruptions < MaxDisruptions
  /\ credValid[sync.cred]
  /\ disruptions' = disruptions + 1
  /\ credValid' = [credValid EXCEPT ![sync.cred] = FALSE]
  /\ UNCHANGED <<serverGen, serverSeq, profileAlive,
               activeEpoch, nextEpoch, pendingReconnect, credRejected, sync,
               stalePrepare, queryCut, nextIntent, intents,
               staleEpochPublished, monotonicViolated, patchWithoutBootstrap,
               staleScopeCommitted, staleQueryPublished>>

(* ---- Quiescent Stutter (only at clean stopped/failed/converged states) ---- *)

QuiescentStutter ==
  /\ ~pendingReconnect.active
  /\ ~stalePrepare
  /\ \A i \in IntentIds : intents[i].status \notin {"sending", "confirmed"}
  /\ \/ activeEpoch = 0
     \/ sync.phase = "failed"
     \/ ( activeEpoch > 0
       /\ sync.phase = "streaming"
       /\ sync.snap /= NoSnap
       /\ queryCut = sync.snap
       /\ sync.snap.profile = sync.profile
       /\ sync.snap.gen = serverGen[sync.actualDb]
       /\ sync.snap.seq = serverSeq[sync.actualDb, sync.snap.profile] )
  /\ UNCHANGED vars

(* ---- Next-State Relation ---- *)

Next ==
  \/ \E m \in {"none", "matching"} : StartInitialSync(m)
  \/ FinishInitialHydration
  \/ \E dA \in Dbs, dD \in DbsOpt, c \in Creds, p \in Profiles : ActivateSwitchEpoch(dA, dD, c, p)
  \/ SignOut
  \/ \E dA \in Dbs, dD \in DbsOpt, c \in Creds, p \in Profiles : StartReconnect(dA, dD, c, p)
  \/ FinishReconnect
  \/ StalePrepareDeliver
  \/ ConnectStreamSuccess
  \/ \E s \in Seqs : ReceiveBootstrap(s)
  \/ FinishPrepareBootstrap
  \/ ReceivePatch
  \/ FinishPreparePatch
  \/ ReceiveGapPatch
  \/ ReceivePatchWithoutBootstrap
  \/ ReceiveRequiredReset
  \/ ReceiveFaultReset
  \/ StreamEOF
  \/ ConnectProbingEOF
  \/ StreamRevokedDrop
  \/ ConnectServerRequired
  \/ ConnectAuthRejected
  \/ ConnectProfile404
  \/ FinishSelectAliveProfile
  \/ FinishSelectAborted
  \/ SubmitIntent
  \/ SubmitIntentRejected
  \/ \E i \in IntentIds : WriteReplyAccepted(i)
  \/ \E i \in IntentIds : WriteReplyAlreadyApplied(i)
  \/ \E i \in IntentIds, o \in {"unchanged", "refused"} : WriteReplyOutcome(i, o)
  \/ ServerRemoteMutation
  \/ ServerRestore
  \/ ServerDeleteProfile
  \/ ServerRevokeCredential
  \/ QuiescentStutter

(* ---- Safety Invariants ---- *)

TypeOK ==
  /\ serverGen \in [Dbs -> Gens]
  /\ serverSeq \in [Dbs \X Profiles -> Seqs]
  /\ profileAlive \in [Dbs \X Profiles -> BOOLEAN]
  /\ credValid \in [Creds -> BOOLEAN]
  /\ disruptions \in 0..MaxDisruptions
  /\ activeEpoch \in Epochs
  /\ nextEpoch \in 1..(MaxEpoch + 1)
  /\ pendingReconnect \in [
       active: BOOLEAN,
       superseded: BOOLEAN,
       srcEpoch: Epochs,
       srcActualDb: DbsOpt,
       srcDeclDb: DbsOpt,
       srcCred: CredsOpt,
       srcProfile: ProfilesOpt,
       dstActualDb: DbsOpt,
       dstDeclDb: DbsOpt,
       dstCred: CredsOpt,
       dstProfile: ProfilesOpt
     ]
  /\ credRejected \in BOOLEAN
  /\ sync \in [
       epoch: Epochs,
       actualDb: DbsOpt,
       declDb: DbsOpt,
       cred: CredsOpt,
       profile: ProfilesOpt,
       scopeOpen: BOOLEAN,
       phase: Phases,
       isReconnect: BOOLEAN,
       scopeChanged: BOOLEAN,
       probing: BOOLEAN,
       connState: ConnStates,
       snap: SnapType,
       prepSnap: SnapType,
       hasBootstrapped: BOOLEAN,
       transferring: BOOLEAN
     ]
  /\ stalePrepare \in BOOLEAN
  /\ queryCut \in SnapType
  /\ nextIntent \in 1..(Cardinality(IntentIds) + 1)
  /\ intents \in [IntentIds -> [
       status: IntentStatuses,
       ownerEpoch: Epochs,
       scopeLive: BOOLEAN,
       originDb: DbsOpt,
       originActualDb: DbsOpt,
       originCred: CredsOpt,
       originProfile: ProfilesOpt,
       pos: PosType,
       carried: BOOLEAN,
       settledCut: CutType
     ]]
  /\ staleEpochPublished \in BOOLEAN
  /\ monotonicViolated \in BOOLEAN
  /\ patchWithoutBootstrap \in BOOLEAN
  /\ staleScopeCommitted \in BOOLEAN
  /\ staleQueryPublished \in BOOLEAN

NoStaleEpochPublish ==
  /\ ~staleEpochPublished
  /\ activeEpoch = 0 => (
       sync.epoch = 0 /\ sync.snap = NoSnap /\ queryCut = NoSnap /\ ~sync.scopeOpen
     )
  /\ activeEpoch > 0 => sync.epoch = activeEpoch
  /\ credRejected => activeEpoch = 0

MonotonicWithinGeneration ==
  /\ ~monotonicViolated
  /\ (activeEpoch > 0 /\ sync.snap /= NoSnap /\ sync.snap.gen = serverGen[sync.actualDb]) =>
       sync.snap.seq <= serverSeq[sync.actualDb, sync.snap.profile]

SettledCoveredBySnapshot ==
  \A i \in IntentIds :
    intents[i].status = "settled" =>
      LET it == intents[i] IN
      /\ it.pos /= NoPos
      /\ it.settledCut /= NoCut
      /\ it.settledCut.gen = it.pos.gen
      /\ it.settledCut.seq >= it.pos.seq
      /\ it.settledCut.profile = it.originProfile
      /\ it.settledCut.db = it.originDb
      /\ it.settledCut.actualDb = it.originActualDb

NoCrossProfileOrDatabaseCarry ==
  \A i \in IntentIds :
    LET it == intents[i] IN
    it.status \in {"sending", "confirmed"} =>
      /\ it.ownerEpoch = activeEpoch
      /\ sync.profile = it.originProfile
      /\ sync.cred = it.originCred
      /\ sync.declDb = it.originDb
      /\ sync.actualDb = it.originActualDb
      /\ (it.carried => it.originDb /= NoDb /\ it.pos /= NoPos /\ it.status = "confirmed")

PatchRequiresBootstrap ==
  /\ ~patchWithoutBootstrap
  /\ (activeEpoch > 0 /\ sync.snap /= NoSnap) =>
       (sync.hasBootstrapped /\ sync.snap.profile = sync.profile)

NoStaleScopeLeak ==
  /\ ~staleScopeCommitted
  /\ ~staleQueryPublished
  /\ (activeEpoch > 0 /\ (sync.scopeChanged \/ sync.probing \/ sync.phase = "selecting_profile")) =>
       /\ sync.snap = NoSnap
       /\ queryCut = NoSnap
       /\ \A i \in IntentIds : intents[i].status \notin {"sending", "confirmed"}
  /\ (activeEpoch > 0 /\ sync.snap /= NoSnap) =>
       /\ sync.snap.profile = sync.profile
       /\ (sync.phase \in {"streaming", "connecting", "backoff"} => queryCut = sync.snap)
  /\ (activeEpoch > 0 /\ sync.phase \in PreparePhases \cup {"failed"}) =>
       queryCut = NoSnap
  /\ (activeEpoch > 0 /\ sync.phase = "failed") =>
       /\ ~sync.scopeOpen
       /\ \A i \in IntentIds : intents[i].status \notin {"sending", "confirmed"}

(* ---- Fairness & Liveness ---- *)

ResolveSendingIntent(i) ==
  \/ WriteReplyAccepted(i)
  \/ WriteReplyAlreadyApplied(i)
  \/ \E o \in {"unchanged", "refused"} : WriteReplyOutcome(i, o)

Fairness ==
  /\ WF_vars(FinishInitialHydration)
  /\ WF_vars(FinishReconnect)
  /\ WF_vars(StalePrepareDeliver)
  /\ WF_vars(ConnectStreamSuccess)
  /\ WF_vars(\E s \in Seqs : ReceiveBootstrap(s))
  /\ WF_vars(FinishPrepareBootstrap)
  /\ WF_vars(ReceivePatch)
  /\ WF_vars(FinishPreparePatch)
  /\ WF_vars(ReceiveRequiredReset)
  /\ WF_vars(ConnectAuthRejected)
  /\ WF_vars(ConnectProfile404)
  /\ WF_vars(StreamRevokedDrop)
  /\ WF_vars(FinishSelectAliveProfile)
  /\ \A i \in IntentIds : WF_vars(ResolveSendingIntent(i))

Spec == Init /\ [][Next]_vars /\ Fairness

AllIntentsResolve ==
  \A i \in IntentIds :
    (intents[i].status \in {"sending", "confirmed"}) ~> (intents[i].status \in TerminalOutcomes)

StableRunning(e) ==
  /\ activeEpoch = e
  /\ sync.phase \notin {"idle", "failed"}
  /\ ~pendingReconnect.active
  /\ credValid[sync.cred]
  /\ profileAlive[sync.actualDb, sync.profile]

Converged(e) ==
  /\ activeEpoch = e
  /\ sync.phase = "streaming"
  /\ sync.snap /= NoSnap
  /\ queryCut = sync.snap
  /\ sync.snap.profile = sync.profile
  /\ sync.snap.gen = serverGen[sync.actualDb]
  /\ sync.snap.seq = serverSeq[sync.actualDb, sync.snap.profile]

StableProfileConverges ==
  \A e \in 1..MaxEpoch : <>[]StableRunning(e) => <>[]Converged(e)

Convergence == AllIntentsResolve /\ StableProfileConverges

=============================================================================
