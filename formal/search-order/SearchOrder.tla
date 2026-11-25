---------------------------- MODULE SearchOrder ----------------------------
(***************************************************************************)
(* Bounded TLA+ model of Todo rewrite Task search execution and client     *)
(* publication/retention (ADR-0026 Formal Model #5, Task M8-3 / ddca9916). *)
(*                                                                         *)
(* Models:                                                                 *)
(*   - Synchronous useLayoutEffect mount/cleanup (life.abort()) paired     *)
(*     with cooperative microtask turn + 5ms macrotask checkpoint yields   *)
(*     in packages/client-core/src/query/{task-query,search-rows,checkpoint}*)
(*   - Cut transitions (Patch vs Bootstrap/Reset) in profile-sync.ts       *)
(*   - Active request supersession (active !== lifetime, aborted signal,   *)
(*     session-bridges.ts snapshot cut fence)                              *)
(*   - Search outcomes ("catalog", "too_broad", "invalid_filter",          *)
(*     "stale_scope") and scope-fenced row retention in                    *)
(*     apps/electron/src/search/use-search-results.ts                      *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS
  Cuts,
  Views,
  Specs,
  Slots,
  MaxInFlight,
  InitialCut,
  InitialView,
  InitialSpec,
  NoVal,
  MutantDropPublishGuard,
  MutantDropViewCurrentCheck,
  MutantDropRetainScope,
  MutantTooBroadPartialRows,
  MutantSplitMatchesSnapshot,
  MutantBreakProgress,
  EnableSettle

VARIABLES
  currentCut,
  preparedCleared,
  rendererSnapshot,
  rendererQuery,
  activeCoreSlot,
  activeEffectSlot,
  slots,
  publication,
  publicationOK,
  stable

vars == <<
  currentCut,
  preparedCleared,
  rendererSnapshot,
  rendererQuery,
  activeCoreSlot,
  activeEffectSlot,
  slots,
  publication,
  publicationOK,
  stable
>>

(***************************************************************************)
(* Canonical cut projections covering same-profile/same-gen Patch (1 <-> 2),*)
(* same-profile Restore generation change (1,2 <-> 3), and Profile switch  *)
(* (1,2,3 <-> 4).                                                          *)
(***************************************************************************)
CutProfile(c) == IF c = 4 THEN 2 ELSE 1
CutGen(c)     == IF c = 3 THEN 2 ELSE 1
CutSeq(c)     == IF c = 2 THEN 2 ELSE 1

OutcomeOf(spec) ==
  CASE spec = 1 -> "catalog"
    [] spec = 2 -> "too_broad"
    [] spec = 3 -> "invalid_filter"
    [] spec = 4 -> "catalog"
    [] OTHER    -> "catalog"

Queries ==
  { q \in [view : Views, spec : Specs] :
      q.view = InitialView \/ q.spec = InitialSpec }
Outcomes == {"catalog", "too_broad", "invalid_filter", "stale_scope"}
Stages == {"Queued", "Yielded", "Resumed"}

SlotRecord == [
  cut   : Cuts,
  query : Queries,
  stage : Stages
]

RetainedRecord == [
  rowsCut      : Cuts,
  matchesCut   : Cuts,
  rowsQuery    : Queries,
  matchesQuery : Queries,
  complete     : BOOLEAN
]

PublicationRecord == [
  snapshot : Cuts,
  query    : Queries,
  outcome  : Outcomes,
  retained : RetainedRecord \cup {NoVal}
]

SameScope(r, snap, q) ==
  /\ CutProfile(r.rowsCut) = CutProfile(snap)
  /\ CutGen(r.rowsCut) = CutGen(snap)
  /\ r.rowsQuery.view = q.view

RetainRows(prev, snap, q) ==
  IF prev = NoVal THEN NoVal
  ELSE IF MutantDropRetainScope THEN prev
  ELSE IF SameScope(prev, snap, q) THEN prev
  ELSE NoVal

PrevRetained == IF publication = NoVal THEN NoVal ELSE publication.retained

ViewCurrent ==
  IF publication = NoVal THEN NoVal
  ELSE IF MutantDropViewCurrentCheck THEN publication
  ELSE IF publication.snapshot = rendererSnapshot /\ publication.query = rendererQuery
       THEN publication
       ELSE NoVal

ViewRetained ==
  IF publication = NoVal THEN NoVal
  ELSE RetainRows(publication.retained, rendererSnapshot, rendererQuery)

ViewPending == ViewCurrent = NoVal

ViewMessage ==
  IF ViewCurrent # NoVal /\ ViewCurrent.outcome \in {"too_broad", "invalid_filter", "stale_scope"}
  THEN ViewCurrent.outcome
  ELSE NoVal

FreeSlots == {s \in Slots : slots[s] = NoVal}
InFlightCount == Cardinality({s \in Slots : slots[s] # NoVal})
MinFreeSlot == CHOOSE i \in FreeSlots : \A j \in FreeSlots : i <= j
FirstSlot == CHOOSE i \in Slots : \A j \in Slots : i <= j

Init ==
  /\ currentCut = InitialCut
  /\ preparedCleared = FALSE
  /\ rendererSnapshot = InitialCut
  /\ rendererQuery = [view |-> InitialView, spec |-> InitialSpec]
  /\ activeCoreSlot = FirstSlot
  /\ activeEffectSlot = FirstSlot
  /\ slots = [s \in Slots |->
       IF s = FirstSlot
       THEN [cut |-> InitialCut,
             query |-> [view |-> InitialView, spec |-> InitialSpec],
             stage |-> "Queued"]
       ELSE NoVal]
  /\ publication = NoVal
  /\ publicationOK = TRUE
  /\ stable = FALSE

(***************************************************************************)
(* Actions                                                                 *)
(***************************************************************************)
ChangeQuery(q) ==
  /\ ~stable
  /\ q \in Queries
  /\ q # rendererQuery
  /\ IF currentCut = rendererSnapshot THEN
       /\ InFlightCount < MaxInFlight
       /\ LET s == MinFreeSlot IN
          /\ rendererQuery' = q
          /\ activeCoreSlot' = s
          /\ activeEffectSlot' = s
          /\ slots' = [slots EXCEPT ![s] = [
               cut   |-> rendererSnapshot,
               query |-> q,
               stage |-> "Queued"
             ]]
          /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot,
                         publication, publicationOK, stable>>
     ELSE IF currentCut = NoVal THEN
       \* session-bridges passes while store snapshot matches, but task-query sees current = null -> stale_scope
       /\ rendererQuery' = q
       /\ publication' = [
            snapshot |-> rendererSnapshot,
            query    |-> q,
            outcome  |-> "stale_scope",
            retained |-> RetainRows(PrevRetained, rendererSnapshot, q)
          ]
       /\ activeEffectSlot' = 0
       /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot,
                      activeCoreSlot, slots, publicationOK, stable>>
     ELSE
       \* session-bridges.ts:152 (active.getSnapshot() !== snapshot) returns undefined (no publish)
       /\ rendererQuery' = q
       /\ activeEffectSlot' = 0
       /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot,
                      activeCoreSlot, slots, publication, publicationOK, stable>>

SuspendForPatch ==
  /\ ~stable
  /\ currentCut = rendererSnapshot
  /\ \E c \in Cuts :
       c # rendererSnapshot /\ CutProfile(c) = CutProfile(rendererSnapshot) /\ CutGen(c) = CutGen(rendererSnapshot)
  /\ currentCut' = NoVal
  /\ preparedCleared' = FALSE
  /\ activeCoreSlot' = 0
  /\ UNCHANGED <<rendererSnapshot, rendererQuery, activeEffectSlot,
                 slots, publication, publicationOK, stable>>

SuspendForReset ==
  /\ ~stable
  /\ currentCut = rendererSnapshot
  /\ currentCut' = NoVal
  /\ preparedCleared' = TRUE
  /\ activeCoreSlot' = 0
  /\ UNCHANGED <<rendererSnapshot, rendererQuery, activeEffectSlot,
                 slots, publication, publicationOK, stable>>

CompleteCutTransition(c) ==
  /\ currentCut = NoVal
  /\ c \in Cuts
  /\ c # rendererSnapshot
  /\ (preparedCleared \/ (CutProfile(c) = CutProfile(rendererSnapshot) /\ CutGen(c) = CutGen(rendererSnapshot)))
  /\ currentCut' = c
  /\ preparedCleared' = FALSE
  /\ UNCHANGED <<rendererSnapshot, rendererQuery, activeCoreSlot,
                 activeEffectSlot, slots, publication, publicationOK, stable>>

DeliverCutToRenderer ==
  /\ currentCut # NoVal
  /\ rendererSnapshot # currentCut
  /\ InFlightCount < MaxInFlight
  /\ LET s == MinFreeSlot IN
     /\ rendererSnapshot' = currentCut
     /\ activeCoreSlot' = s
     /\ activeEffectSlot' = s
     /\ slots' = [slots EXCEPT ![s] = [
          cut   |-> currentCut,
          query |-> rendererQuery,
          stage |-> "Queued"
        ]]
     /\ UNCHANGED <<currentCut, preparedCleared, rendererQuery,
                    publication, publicationOK, stable>>

YieldCheckpoint(s) ==
  /\ slots[s] # NoVal
  /\ slots[s].stage = "Queued"
  /\ OutcomeOf(slots[s].query.spec) \in {"catalog", "too_broad"}
  /\ s = activeCoreSlot
  /\ s = activeEffectSlot
  /\ slots' = [slots EXCEPT ![s].stage = "Yielded"]
  /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot, rendererQuery,
                 activeCoreSlot, activeEffectSlot,
                 publication, publicationOK, stable>>

ResumeCheckpoint(s) ==
  /\ ~MutantBreakProgress
  /\ slots[s] # NoVal
  /\ slots[s].stage = "Yielded"
  /\ s = activeCoreSlot
  /\ s = activeEffectSlot
  /\ slots' = [slots EXCEPT ![s].stage = "Resumed"]
  /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot, rendererQuery,
                 activeCoreSlot, activeEffectSlot,
                 publication, publicationOK, stable>>

CompleteQuery(s) ==
  /\ slots[s] # NoVal
  /\ slots[s].stage \in {"Queued", "Resumed"}
  /\ LET req == slots[s]
         outcome == OutcomeOf(req.query.spec)
         cutOK == req.cut = currentCut
         activeOK == s = activeCoreSlot
         effectOK == s = activeEffectSlot
         guardOK == cutOK /\ activeOK /\ effectOK
     IN
     /\ IF guardOK \/ MutantDropPublishGuard THEN
          LET nextRetained ==
                CASE outcome = "catalog" ->
                       IF MutantSplitMatchesSnapshot /\ PrevRetained # NoVal /\
                          (PrevRetained.matchesCut # req.cut \/ PrevRetained.matchesQuery # req.query)
                       THEN [rowsCut      |-> req.cut,
                             matchesCut   |-> PrevRetained.matchesCut,
                             rowsQuery    |-> req.query,
                             matchesQuery |-> PrevRetained.matchesQuery,
                             complete     |-> TRUE]
                       ELSE [rowsCut      |-> req.cut,
                             matchesCut   |-> req.cut,
                             rowsQuery    |-> req.query,
                             matchesQuery |-> req.query,
                             complete     |-> TRUE]
                  [] outcome = "too_broad" ->
                       IF MutantTooBroadPartialRows
                       THEN [rowsCut      |-> req.cut,
                             matchesCut   |-> req.cut,
                             rowsQuery    |-> req.query,
                             matchesQuery |-> req.query,
                             complete     |-> FALSE]
                       ELSE RetainRows(PrevRetained, req.cut, req.query)
                  [] OTHER -> RetainRows(PrevRetained, req.cut, req.query)
          IN
          /\ publication' = [
               snapshot |-> req.cut,
               query    |-> req.query,
               outcome  |-> outcome,
               retained |-> nextRetained
             ]
          /\ publicationOK' = (publicationOK /\ guardOK)
        ELSE IF ~cutOK /\ effectOK THEN
          \* task-query.ts:271 throws stale_scope when cut !== current and effect was not aborted
          /\ publication' = [
               snapshot |-> req.cut,
               query    |-> req.query,
               outcome  |-> "stale_scope",
               retained |-> RetainRows(PrevRetained, req.cut, req.query)
             ]
          /\ publicationOK' = (publicationOK /\ req.cut = rendererSnapshot /\ req.query = rendererQuery)
        ELSE
          UNCHANGED <<publication, publicationOK>>
     /\ slots' = [slots EXCEPT ![s] = NoVal]
     /\ activeCoreSlot' = IF activeCoreSlot = s THEN 0 ELSE activeCoreSlot
     /\ activeEffectSlot' = IF activeEffectSlot = s THEN 0 ELSE activeEffectSlot
     /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot, rendererQuery, stable>>

CancelSlot(s) ==
  /\ slots[s] # NoVal
  /\ (s # activeCoreSlot \/ s # activeEffectSlot \/ slots[s].cut # currentCut)
  /\ LET req == slots[s]
         cutOK == req.cut = currentCut
         effectOK == s = activeEffectSlot
     IN
     /\ IF ~cutOK /\ effectOK THEN
          /\ publication' = [
               snapshot |-> req.cut,
               query    |-> req.query,
               outcome  |-> "stale_scope",
               retained |-> RetainRows(PrevRetained, req.cut, req.query)
             ]
          /\ publicationOK' = (publicationOK /\ req.cut = rendererSnapshot /\ req.query = rendererQuery)
        ELSE
          UNCHANGED <<publication, publicationOK>>
     /\ slots' = [slots EXCEPT ![s] = NoVal]
     /\ activeCoreSlot' = IF activeCoreSlot = s THEN 0 ELSE activeCoreSlot
     /\ activeEffectSlot' = IF activeEffectSlot = s THEN 0 ELSE activeEffectSlot
     /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot, rendererQuery, stable>>

Settle ==
  /\ EnableSettle
  /\ ~stable
  /\ stable' = TRUE
  /\ UNCHANGED <<currentCut, preparedCleared, rendererSnapshot, rendererQuery,
                 activeCoreSlot, activeEffectSlot, slots,
                 publication, publicationOK>>

Next ==
  \/ \E q \in Queries : ChangeQuery(q)
  \/ SuspendForPatch
  \/ SuspendForReset
  \/ \E c \in Cuts : CompleteCutTransition(c)
  \/ DeliverCutToRenderer
  \/ \E s \in Slots :
       \/ YieldCheckpoint(s)
       \/ ResumeCheckpoint(s)
       \/ CompleteQuery(s)
       \/ CancelSlot(s)
  \/ Settle

Spec == Init /\ [][Next]_vars

FairSpec ==
  /\ Spec
  /\ WF_vars(\E c \in Cuts : CompleteCutTransition(c))
  /\ WF_vars(DeliverCutToRenderer)
  /\ \A s \in Slots :
       /\ WF_vars(ResumeCheckpoint(s))
       /\ WF_vars(CompleteQuery(s))
       /\ WF_vars(CancelSlot(s))

(***************************************************************************)
(* Invariants and Liveness Properties                                      *)
(***************************************************************************)
TypeOK ==
  /\ currentCut \in Cuts \cup {NoVal}
  /\ preparedCleared \in BOOLEAN
  /\ rendererSnapshot \in Cuts
  /\ rendererQuery \in Queries
  /\ activeCoreSlot \in Slots \cup {0}
  /\ activeEffectSlot \in Slots \cup {0}
  /\ slots \in [Slots -> SlotRecord \cup {NoVal}]
  /\ publication \in PublicationRecord \cup {NoVal}
  /\ publicationOK \in BOOLEAN
  /\ stable \in BOOLEAN
  /\ (activeCoreSlot = 0 \/ slots[activeCoreSlot] # NoVal)
  /\ (activeEffectSlot = 0 \/ slots[activeEffectSlot] # NoVal)

OneSnapshot ==
  /\ (publication # NoVal /\ publication.retained # NoVal) =>
       /\ publication.retained.rowsCut = publication.retained.matchesCut
       /\ publication.retained.rowsQuery = publication.retained.matchesQuery
  /\ (publication # NoVal /\ publication.outcome = "catalog") =>
       /\ publication.retained # NoVal
       /\ publication.retained.rowsCut = publication.snapshot
       /\ publication.retained.rowsQuery = publication.query

LatestPublication == publicationOK

ShowingIsCurrent ==
  ~ViewPending =>
    /\ publication # NoVal
    /\ publication.snapshot = rendererSnapshot
    /\ publication.query = rendererQuery
    /\ (publication.outcome = "catalog" =>
         /\ publication.retained # NoVal
         /\ publication.retained.rowsCut = rendererSnapshot
         /\ publication.retained.rowsQuery = rendererQuery)

RetainedScopeSafety ==
  /\ (ViewRetained # NoVal => SameScope(ViewRetained, rendererSnapshot, rendererQuery))
  /\ (publication # NoVal /\ publication.retained # NoVal =>
       SameScope(publication.retained, publication.snapshot, publication.query))

TooBroadIsolation ==
  /\ (publication # NoVal /\ publication.retained # NoVal =>
       /\ publication.retained.complete
       /\ OutcomeOf(publication.retained.rowsQuery.spec) = "catalog")
  /\ (ViewCurrent # NoVal /\ ViewCurrent.outcome = "too_broad" =>
       /\ ViewMessage = "too_broad"
       /\ (ViewRetained # NoVal =>
            /\ ViewRetained.complete
            /\ OutcomeOf(ViewRetained.rowsQuery.spec) = "catalog"))

Convergence ==
  stable ~> (currentCut = rendererSnapshot /\ ~ViewPending /\ ViewCurrent # NoVal)

=============================================================================
