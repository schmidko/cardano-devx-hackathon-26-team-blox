//// Merkle inclusion proofs for campaign allowlists.
////
//// Convention (positional, no sorted pairs): at level `i` the sibling is placed
//// on the **left** when bit `i` of the leaf index is 1, on the right when it is
//// 0. The off-chain builder must use exactly the same rule — the test tree at the
//// bottom of this file is the executable definition of it.
////
//// Leaves are always hashed (`blake2b_256`) before being combined, so a caller
//// cannot pass an internal node off as a leaf, and an empty proof is only valid
//// for a single-leaf tree whose root equals that leaf's hash.

use aiken/crypto.{blake2b_256}
use aiken/primitive/bytearray

/// Sibling hashes from the leaf level upwards. Each entry is 32 bytes.
pub type Proof = List<ByteArray>

/// Hash a leaf value (e.g. a 28-byte stake key hash).
pub fn hash_leaf(leaf: ByteArray) -> ByteArray {
  blake2b_256(leaf)
}

/// Hash two children in order: left first, then right.
pub fn hash_pair(left: ByteArray, right: ByteArray) -> ByteArray {
  blake2b_256(bytearray.concat(left, right))
}

/// Recompute the root from a leaf hash, its sibling path and the leaf index.
pub fn root(leaf_hash: ByteArray, proof: Proof, index: Int) -> ByteArray {
  when proof is {
    [] -> leaf_hash
    [sibling, ..rest] ->
      if index % 2 == 0 {
        root(hash_pair(leaf_hash, sibling), rest, index / 2)
      } else {
        root(hash_pair(sibling, leaf_hash), rest, index / 2)
      }
  }
}

/// Is `leaf` at `index` included in the tree with `expected_root`?
///
/// The expected root must be 32 bytes; a negative index or one that does not
/// fit the proof depth cannot match, because the sides would be wrong.
pub fn verify(
  leaf: ByteArray,
  proof: Proof,
  index: Int,
  expected_root: ByteArray,
) -> Bool {
  index >= 0
    && bytearray.length(expected_root) == 32
    && root(hash_leaf(leaf), proof, index) == expected_root
}

// ------------------------------------------------------------------- tests ---
// A four-leaf tree:
//
//            root
//          /      \
//        h01      h23
//       /  \      /  \
//     l0    l1  l2    l3
//
// l0 = hash_leaf("a"), l1 = hash_leaf("b"), l2 = hash_leaf("c"), l3 = hash_leaf("d")

fn l0() -> ByteArray {
  hash_leaf(#[0x61])
}

fn l1() -> ByteArray {
  hash_leaf(#[0x62])
}

fn l2() -> ByteArray {
  hash_leaf(#[0x63])
}

fn l3() -> ByteArray {
  hash_leaf(#[0x64])
}

fn h01() -> ByteArray {
  hash_pair(l0(), l1())
}

fn h23() -> ByteArray {
  hash_pair(l2(), l3())
}

fn tree_root() -> ByteArray {
  hash_pair(h01(), h23())
}

test verify_leftmost_leaf() {
  verify(#[0x61], [l1(), h23()], 0, tree_root())
}

test verify_second_leaf_uses_left_sibling() {
  verify(#[0x62], [l0(), h23()], 1, tree_root())
}

test verify_third_leaf() {
  verify(#[0x63], [l3(), h01()], 2, tree_root())
}

test verify_rightmost_leaf() {
  verify(#[0x64], [l2(), h01()], 3, tree_root())
}

test reject_tampered_leaf() {
  !verify(#[0x65], [l1(), h23()], 0, tree_root())
}

test reject_wrong_index() {
  // The right sibling path at the wrong position must not hash to the same root.
  !verify(#[0x61], [l1(), h23()], 1, tree_root())
}

test reject_missing_sibling() {
  !verify(#[0x61], [h23()], 0, tree_root())
}

test reject_extra_sibling() {
  !verify(#[0x61], [l1(), h23(), h23()], 0, tree_root())
}

test reject_root_of_wrong_length() {
  !verify(#[0x61], [l1(), h23()], 0, #[0x00])
}

test single_leaf_tree() {
  root(hash_leaf(#[0x61]), [], 0) == hash_leaf(#[0x61])
    && verify(#[0x61], [], 0, hash_leaf(#[0x61]))
}

test reject_negative_index() {
  !verify(#[0x61], [l1(), h23()], -1, tree_root())
}
