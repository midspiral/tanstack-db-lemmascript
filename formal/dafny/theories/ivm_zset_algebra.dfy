// Pure unbounded Dafny mathematical theory of @tanstack/db-ivm's Z-set
// differential algebra (DBSP / D2 foundations):
//   - Z-set Abelian group laws (commutativity, associativity, identity, inverse, subtraction)
//   - MultiSet.consolidate homomorphism: consolidate(xs ++ ys) == consolidate(xs) + consolidate(ys)
//   - Filter & scale linearity
//   - Inner-join bilinearity: (A + dA) ⋈ (B + dB) == A⋈B + dA⋈B + A⋈dB + dA⋈dB
//   - Outer / anti-join incremental exactness (with additive key mass)
//   - Distinct visibility incremental exactness
//   - Reduce incremental delta exactness
//
// This is a pure mathematical specification/theory (not a parallel TypeScript rewrite);
// concrete shipping TypeScript implementations are verified directly in-place under
// `formal/dafny/packages/**`.

datatype WeightedEntry = WeightedEntry(key: int, weight: int)

type ZSet<K> = map<K, int>

ghost predicate ValidZSet<K>(z: ZSet<K>)
{
  forall k :: k in z ==> z[k] != 0
}

ghost function Weight<K>(z: ZSet<K>, k: K): int
{
  if k in z then z[k] else 0
}

ghost function ZEmpty<K>(): ZSet<K>
{
  map[]
}

ghost function ZAdd<K>(a: ZSet<K>, b: ZSet<K>): ZSet<K>
{
  map k | k in (a.Keys + b.Keys) && Weight(a, k) + Weight(b, k) != 0 ::
    Weight(a, k) + Weight(b, k)
}

ghost function ZNeg<K>(a: ZSet<K>): ZSet<K>
{
  map k | k in a.Keys && -Weight(a, k) != 0 :: -Weight(a, k)
}

ghost function ZSub<K>(a: ZSet<K>, b: ZSet<K>): ZSet<K>
{
  ZAdd(a, ZNeg(b))
}

ghost function ZScale<K>(c: int, a: ZSet<K>): ZSet<K>
{
  map k | k in a.Keys && c * Weight(a, k) != 0 :: c * Weight(a, k)
}

ghost function ZFilter<K>(a: ZSet<K>, p: K -> bool): ZSet<K>
{
  map k | k in a.Keys && p(k) && Weight(a, k) != 0 :: Weight(a, k)
}

lemma ZSetExt<K>(a: ZSet<K>, b: ZSet<K>)
  requires ValidZSet(a) && ValidZSet(b)
  requires forall k :: Weight(a, k) == Weight(b, k)
  ensures a == b
{
  assert a.Keys == b.Keys by {
    forall k ensures k in a.Keys <==> k in b.Keys {
      assert Weight(a, k) == Weight(b, k);
    }
  }
  assert forall k :: k in a ==> a[k] == b[k] by {
    forall k | k in a ensures a[k] == b[k] {
      assert Weight(a, k) == Weight(b, k);
    }
  }
}

lemma WeightZAdd<K>(a: ZSet<K>, b: ZSet<K>, k: K)
  ensures Weight(ZAdd(a, b), k) == Weight(a, k) + Weight(b, k)
{
}

lemma WeightZNeg<K>(a: ZSet<K>, k: K)
  ensures Weight(ZNeg(a), k) == -Weight(a, k)
{
}

lemma WeightZScale<K>(c: int, a: ZSet<K>, k: K)
  ensures Weight(ZScale(c, a), k) == c * Weight(a, k)
{
}

lemma WeightZFilter<K>(a: ZSet<K>, p: K -> bool, k: K)
  ensures Weight(ZFilter(a, p), k) == (if p(k) then Weight(a, k) else 0)
{
}

// --- Abelian Group Laws for Z-Sets ---

lemma Thm_ZAddValid<K>(a: ZSet<K>, b: ZSet<K>)
  ensures ValidZSet(ZAdd(a, b))
{}

lemma Thm_ZAddCommutative<K>(a: ZSet<K>, b: ZSet<K>)
  ensures ZAdd(a, b) == ZAdd(b, a)
{
  ZSetExt(ZAdd(a, b), ZAdd(b, a));
}

lemma Thm_ZAddAssociative<K>(a: ZSet<K>, b: ZSet<K>, c: ZSet<K>)
  ensures ZAdd(ZAdd(a, b), c) == ZAdd(a, ZAdd(b, c))
{
  ZSetExt(ZAdd(ZAdd(a, b), c), ZAdd(a, ZAdd(b, c)));
}

lemma Thm_ZAddIdentity<K>(a: ZSet<K>)
  requires ValidZSet(a)
  ensures ZAdd(a, ZEmpty()) == a && ZAdd(ZEmpty(), a) == a
{
  ZSetExt(ZAdd(a, ZEmpty()), a);
  ZSetExt(ZAdd(ZEmpty(), a), a);
}

lemma Thm_ZAddInverse<K>(a: ZSet<K>)
  ensures ZAdd(a, ZNeg(a)) == ZEmpty()
{
  ZSetExt(ZAdd(a, ZNeg(a)), ZEmpty());
}

lemma Thm_ZSubCancel<K>(a: ZSet<K>, b: ZSet<K>)
  requires ValidZSet(a)
  ensures ZAdd(b, ZSub(a, b)) == a
{
  ZSetExt(ZAdd(b, ZSub(a, b)), a);
}

// --- Consolidation Homomorphism (MultiSet.consolidate) ---

ghost function SeqWeight(xs: seq<WeightedEntry>, k: int): int
{
  if |xs| == 0 then 0
  else SeqWeight(xs[..|xs|-1], k) + (if xs[|xs|-1].key == k then xs[|xs|-1].weight else 0)
}

lemma SeqWeightAppend(xs: seq<WeightedEntry>, e: WeightedEntry, k: int)
  ensures SeqWeight(xs + [e], k) == SeqWeight(xs, k) + (if e.key == k then e.weight else 0)
{
  var full := xs + [e];
  assert full[..|full|-1] == xs;
}

lemma SeqWeightConcat(xs: seq<WeightedEntry>, ys: seq<WeightedEntry>, k: int)
  ensures SeqWeight(xs + ys, k) == SeqWeight(xs, k) + SeqWeight(ys, k)
  decreases |ys|
{
  if |ys| == 0 {
    assert xs + ys == xs;
  } else {
    var yp := ys[..|ys|-1];
    var last := ys[|ys|-1];
    assert xs + ys == (xs + yp) + [last];
    SeqWeightAppend(xs + yp, last, k);
    SeqWeightConcat(xs, yp, k);
    SeqWeightAppend(yp, last, k);
  }
}

ghost function KeysOfSeq(xs: seq<WeightedEntry>): set<int>
{
  set i | 0 <= i < |xs| :: xs[i].key
}

lemma SeqWeightOutsideKeys(xs: seq<WeightedEntry>, k: int)
  requires k !in KeysOfSeq(xs)
  ensures SeqWeight(xs, k) == 0
  decreases |xs|
{
  if |xs| > 0 {
    var pref := xs[..|xs|-1];
    assert forall i :: 0 <= i < |pref| ==> pref[i] == xs[i];
    assert k !in KeysOfSeq(pref);
    assert xs[|xs|-1].key != k;
    SeqWeightOutsideKeys(pref, k);
  }
}

ghost function ConsolidateSeq(xs: seq<WeightedEntry>): ZSet<int>
{
  map k | k in KeysOfSeq(xs) && SeqWeight(xs, k) != 0 :: SeqWeight(xs, k)
}

lemma WeightConsolidate(xs: seq<WeightedEntry>, k: int)
  ensures Weight(ConsolidateSeq(xs), k) == SeqWeight(xs, k)
{
  if k !in KeysOfSeq(xs) {
    SeqWeightOutsideKeys(xs, k);
  }
}

lemma Thm_ConsolidateHomomorphism(xs: seq<WeightedEntry>, ys: seq<WeightedEntry>)
  ensures ValidZSet(ConsolidateSeq(xs + ys))
  ensures ConsolidateSeq(xs + ys) == ZAdd(ConsolidateSeq(xs), ConsolidateSeq(ys))
{
  forall k ensures Weight(ConsolidateSeq(xs + ys), k) == Weight(ZAdd(ConsolidateSeq(xs), ConsolidateSeq(ys)), k) {
    WeightConsolidate(xs + ys, k);
    WeightConsolidate(xs, k);
    WeightConsolidate(ys, k);
    SeqWeightConcat(xs, ys, k);
  }
  ZSetExt(ConsolidateSeq(xs + ys), ZAdd(ConsolidateSeq(xs), ConsolidateSeq(ys)));
}

// --- Linearity of Filter & Scale ---

lemma Thm_FilterLinear<K>(a: ZSet<K>, dA: ZSet<K>, p: K -> bool)
  ensures ZFilter(ZAdd(a, dA), p) == ZAdd(ZFilter(a, p), ZFilter(dA, p))
{
  ZSetExt(ZFilter(ZAdd(a, dA), p), ZAdd(ZFilter(a, p), ZFilter(dA, p)));
}

lemma MulDist(c: int, x: int, y: int)
  ensures c * (x + y) == c * x + c * y
{}

lemma Thm_ScaleLinear<K>(c: int, a: ZSet<K>, dA: ZSet<K>)
  ensures ZScale(c, ZAdd(a, dA)) == ZAdd(ZScale(c, a), ZScale(c, dA))
{
  var lhs := ZScale(c, ZAdd(a, dA));
  var rhs := ZAdd(ZScale(c, a), ZScale(c, dA));
  forall k ensures Weight(lhs, k) == Weight(rhs, k) {
    WeightZScale(c, ZAdd(a, dA), k);
    WeightZAdd(a, dA, k);
    WeightZAdd(ZScale(c, a), ZScale(c, dA), k);
    WeightZScale(c, a, k);
    WeightZScale(c, dA, k);
    MulDist(c, Weight(a, k), Weight(dA, k));
  }
  ZSetExt(lhs, rhs);
}

// --- Keyed Relations & All 5 Join Modes (Inner, Left, Right, Full, Anti) ---

datatype Row = Row(k: int, v: int)
datatype JoinRow = JoinRow(k: int, v1: int, v2: int)

ghost function InnerJoinKeys(a: ZSet<Row>, b: ZSet<Row>): set<JoinRow>
{
  set r1, r2 | r1 in a.Keys && r2 in b.Keys && r1.k == r2.k :: JoinRow(r1.k, r1.v, r2.v)
}

opaque ghost function ZInnerJoin(a: ZSet<Row>, b: ZSet<Row>): ZSet<JoinRow>
{
  map j | j in InnerJoinKeys(a, b) && Weight(a, Row(j.k, j.v1)) * Weight(b, Row(j.k, j.v2)) != 0 ::
    Weight(a, Row(j.k, j.v1)) * Weight(b, Row(j.k, j.v2))
}

lemma ValidZInnerJoin(a: ZSet<Row>, b: ZSet<Row>)
  ensures ValidZSet(ZInnerJoin(a, b))
{
  reveal ZInnerJoin();
}

lemma WeightInnerJoin(a: ZSet<Row>, b: ZSet<Row>, j: JoinRow)
  ensures Weight(ZInnerJoin(a, b), j) == Weight(a, Row(j.k, j.v1)) * Weight(b, Row(j.k, j.v2))
{
  reveal ZInnerJoin();
  var r1 := Row(j.k, j.v1);
  var r2 := Row(j.k, j.v2);
  if r1 in a.Keys && r2 in b.Keys {
    assert j in InnerJoinKeys(a, b);
  } else {
    assert Weight(a, r1) == 0 || Weight(b, r2) == 0;
  }
}

lemma MulBilinear(a0: int, da: int, b0: int, db: int)
  ensures (a0 + da) * (b0 + db) == a0 * b0 + da * b0 + a0 * db + da * db
{}

// Unbounded Bilinearity Theorem for JoinOperator.run (join.ts:100-103):
// (A + ΔA) ⋈ (B + ΔB) == (A ⋈ B) + (ΔA ⋈ B) + (A ⋈ ΔB) + (ΔA ⋈ ΔB)
lemma Thm_InnerJoinBilinear(a: ZSet<Row>, dA: ZSet<Row>, b: ZSet<Row>, dB: ZSet<Row>)
  ensures ZInnerJoin(ZAdd(a, dA), ZAdd(b, dB))
       == ZAdd(ZInnerJoin(a, b),
               ZAdd(ZInnerJoin(dA, b),
                    ZAdd(ZInnerJoin(a, dB), ZInnerJoin(dA, dB))))
{
  var lhs := ZInnerJoin(ZAdd(a, dA), ZAdd(b, dB));
  var rhs := ZAdd(ZInnerJoin(a, b),
                  ZAdd(ZInnerJoin(dA, b),
                       ZAdd(ZInnerJoin(a, dB), ZInnerJoin(dA, dB))));
  ValidZInnerJoin(ZAdd(a, dA), ZAdd(b, dB));
  forall j: JoinRow ensures Weight(lhs, j) == Weight(rhs, j) {
    WeightInnerJoin(ZAdd(a, dA), ZAdd(b, dB), j);
    WeightInnerJoin(a, b, j);
    WeightInnerJoin(dA, b, j);
    WeightInnerJoin(a, dB, j);
    WeightInnerJoin(dA, dB, j);
    MulBilinear(
      Weight(a, Row(j.k, j.v1)),
      Weight(dA, Row(j.k, j.v1)),
      Weight(b, Row(j.k, j.v2)),
      Weight(dB, Row(j.k, j.v2))
    );
  }
  ZSetExt(lhs, rhs);
}

// Consolidated key multiplicity in an Index (Index.getConsolidatedMultiplicity)
ghost function KeyMassOfSet(s: set<Row>, z: ZSet<Row>, k: int): int
  decreases |s|
{
  if s == {} then 0
  else
    var r :| r in s;
    (if r.k == k then Weight(z, r) else 0) + KeyMassOfSet(s - {r}, z, k)
}

lemma KeyMassSplit(s: set<Row>, r: Row, z: ZSet<Row>, k: int)
  requires r in s
  ensures KeyMassOfSet(s, z, k) == (if r.k == k then Weight(z, r) else 0) + KeyMassOfSet(s - {r}, z, k)
  decreases |s|
{
  var r0 :| r0 in s && KeyMassOfSet(s, z, k) == (if r0.k == k then Weight(z, r0) else 0) + KeyMassOfSet(s - {r0}, z, k);
  if r0 != r {
    assert r in s - {r0};
    KeyMassSplit(s - {r0}, r, z, k);
    assert r0 in s - {r};
    KeyMassSplit(s - {r}, r0, z, k);
    assert (s - {r0}) - {r} == (s - {r}) - {r0};
  }
}

lemma KeyMassSubset(s1: set<Row>, s2: set<Row>, z: ZSet<Row>, k: int)
  requires s1 <= s2
  requires forall r :: r in s2 - s1 ==> Weight(z, r) == 0
  ensures KeyMassOfSet(s1, z, k) == KeyMassOfSet(s2, z, k)
  decreases |s2 - s1|
{
  if s2 - s1 == {} {
    assert s1 == s2;
  } else {
    var r :| r in s2 - s1;
    KeyMassSplit(s2, r, z, k);
    assert s1 <= s2 - {r};
    KeyMassSubset(s1, s2 - {r}, z, k);
  }
}

lemma KeyMassAddOnSet(s: set<Row>, a: ZSet<Row>, b: ZSet<Row>, k: int)
  ensures KeyMassOfSet(s, ZAdd(a, b), k) == KeyMassOfSet(s, a, k) + KeyMassOfSet(s, b, k)
  decreases |s|
{
  if s != {} {
    var r :| r in s;
    KeyMassSplit(s, r, ZAdd(a, b), k);
    KeyMassSplit(s, r, a, k);
    KeyMassSplit(s, r, b, k);
    KeyMassAddOnSet(s - {r}, a, b, k);
  }
}

ghost function KeyMass(z: ZSet<Row>, k: int): int
{
  KeyMassOfSet(z.Keys, z, k)
}

lemma Thm_KeyMassAdditive(a: ZSet<Row>, b: ZSet<Row>, k: int)
  ensures KeyMass(ZAdd(a, b), k) == KeyMass(a, k) + KeyMass(b, k)
{
  var u := a.Keys + b.Keys;
  assert ZAdd(a, b).Keys <= u;
  KeyMassSubset(ZAdd(a, b).Keys, u, ZAdd(a, b), k);
  KeyMassSubset(a.Keys, u, a, k);
  KeyMassSubset(b.Keys, u, b, k);
  KeyMassAddOnSet(u, a, b, k);
}

// Left-outer null-extended rows (also the exact semantics of Anti-Join!):
// A row (k, v) from A appears with null right partner iff KeyMass(B, k) == 0.
ghost function ZOuterNulls(a: ZSet<Row>, b: ZSet<Row>): ZSet<Row>
{
  map r | r in a.Keys && KeyMass(b, r.k) == 0 && Weight(a, r) != 0 :: Weight(a, r)
}

lemma WeightOuterNulls(a: ZSet<Row>, b: ZSet<Row>, r: Row)
  ensures Weight(ZOuterNulls(a, b), r) == (if KeyMass(b, r.k) == 0 then Weight(a, r) else 0)
{}

// Exact model of `emitOuterResults(deltaA, indexA, deltaB, indexB)` (join.ts:154-196):
ghost function EmitOuterDelta(a: ZSet<Row>, dA: ZSet<Row>, b: ZSet<Row>, dB: ZSet<Row>): ZSet<Row>
{
  var deltaPart := map r | r in dA.Keys && KeyMass(b, r.k) + KeyMass(dB, r.k) == 0 && Weight(dA, r) != 0 ::
    Weight(dA, r);
  var transPart := map r | r in a.Keys && ((KeyMass(b, r.k) == 0) != (KeyMass(b, r.k) + KeyMass(dB, r.k) == 0)) && Weight(a, r) != 0 ::
    (if KeyMass(b, r.k) == 0 then -Weight(a, r) else Weight(a, r));
  ZAdd(deltaPart, transPart)
}

// Unbounded Exactness Theorem for Left-Outer, Right-Outer, Full-Outer & Anti Join:
// ZOuterNulls(A + ΔA, B + ΔB) == ZOuterNulls(A, B) + EmitOuterDelta(A, ΔA, B, ΔB)
lemma Thm_OuterAndAntiJoinIncremental(a: ZSet<Row>, dA: ZSet<Row>, b: ZSet<Row>, dB: ZSet<Row>)
  ensures ZOuterNulls(ZAdd(a, dA), ZAdd(b, dB))
       == ZAdd(ZOuterNulls(a, b), EmitOuterDelta(a, dA, b, dB))
{
  var lhs := ZOuterNulls(ZAdd(a, dA), ZAdd(b, dB));
  var rhs := ZAdd(ZOuterNulls(a, b), EmitOuterDelta(a, dA, b, dB));
  forall r: Row ensures Weight(lhs, r) == Weight(rhs, r) {
    Thm_KeyMassAdditive(b, dB, r.k);
    WeightOuterNulls(ZAdd(a, dA), ZAdd(b, dB), r);
    WeightOuterNulls(a, b, r);
  }
  ZSetExt(lhs, rhs);
}

// --- Distinct Operator Incremental Exactness (distinct.ts:78-90) ---

ghost function ZDistinct<K>(a: ZSet<K>): ZSet<K>
{
  map k | k in a.Keys && Weight(a, k) > 0 :: 1
}

ghost function DistinctVisibilityDelta(prevMult: int, delta: int): int
{
  if (prevMult + delta > 0) == (prevMult > 0) then 0
  else if prevMult + delta > 0 then 1
  else -1
}

ghost function DistinctBatchDelta<K>(a: ZSet<K>, dA: ZSet<K>): ZSet<K>
{
  map k | k in dA.Keys && DistinctVisibilityDelta(Weight(a, k), Weight(dA, k)) != 0 ::
    DistinctVisibilityDelta(Weight(a, k), Weight(dA, k))
}

lemma Thm_DistinctIncremental<K>(a: ZSet<K>, dA: ZSet<K>)
  ensures ZDistinct(ZAdd(a, dA)) == ZAdd(ZDistinct(a), DistinctBatchDelta(a, dA))
{
  var lhs := ZDistinct(ZAdd(a, dA));
  var rhs := ZAdd(ZDistinct(a), DistinctBatchDelta(a, dA));
  forall k ensures Weight(lhs, k) == Weight(rhs, k) {}
  ZSetExt(lhs, rhs);
}

// --- Reduce Operator Incremental Exactness (reduce.ts:54-137) ---

ghost function ReduceStepDelta<K>(oldOut: ZSet<K>, newOut: ZSet<K>): ZSet<K>
{
  ZSub(newOut, oldOut)
}

lemma Thm_ReduceIncremental<K>(oldOut: ZSet<K>, newOut: ZSet<K>)
  requires ValidZSet(newOut)
  ensures ZAdd(oldOut, ReduceStepDelta(oldOut, newOut)) == newOut
{
  Thm_ZSubCancel(newOut, oldOut);
}
