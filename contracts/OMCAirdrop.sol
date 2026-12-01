// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  Omniverse Compute (OMC) — community airdrop claim contract
 * @notice Claims are authorised by a Merkle root built from the registration
 *         ledger (website/api/_lib/schema.generated.js). Each wallet may claim
 *         at most its frozen `entries` (<= 10). Every entry costs a flat
 *         0.01 BNB processing fee, paid in the claim transaction and split
 *         60% ecosystem / 40% team operations to two addresses fixed in the
 *         constructor. The fee is not refundable and is not indexed to the OMC
 *         price.
 *
 *         The campaign opens on `claimOpen` and has no closing date. It ends
 *         when the pool is empty — 1,000,000 entries of 20 OMC — and not
 *         before. A wallet that arrives after the last slot gets nothing,
 *         whoever it is and whatever its remaining cap says.
 *
 * PERMISSIONS
 * -----------
 * The owner can do exactly three things, and they are all about the ledger,
 * never about money:
 *   1. rotate the Merkle root, so registrations that arrive after the first
 *      freeze can still be paid. Every rotation emits MerkleRootUpdated with
 *      both hashes, and each root is published off-chain, so the sequence is
 *      auditable. A rotation replaces the whole ledger, not a patch of it —
 *      the generator rebuilds from the complete snapshot every time.
 *   2. hand the ownership to another address (a multisig, typically).
 *   3. renounce ownership, permanently, in one transaction.
 *
 * The owner cannot change the fee, the per-entry amount, the caps, the token,
 * either treasury address or the opening time — all of those are immutable —
 * and there is no function that moves tokens out of the contract. The pool
 * leaves only through claim().
 *
 * Merkle leaf (must match the off-chain generator exactly):
 *     keccak256(abi.encodePacked(wallet, entries))
 * where `wallet` is 20 bytes and `entries` is uint256. The off-chain tree must
 * use the same sorted-pair hashing as `_verifyProof` below (OpenZeppelin
 * MerkleProof standard).
 *
 * WHAT THIS IS NOT
 * ----------------
 *   - Not the registration ledger. Registration is a signed message recorded
 *     off-chain; this contract only handles the on-chain claim.
 *   - Not a sale, not an investment, not a refundable deposit.
 */

/// @dev minimal ERC-20 surface the airdrop needs
interface IERC20LikeAirdrop {
    function transfer(address to, uint256 value) external returns (bool);
}

contract OMCAirdrop {
    /* ----------------------------- constants ---------------------------- */

    /// @dev 20 OMC per entry, 18 decimals — from contracts/params.json airdrop.perEntry
    uint256 public constant PER_ENTRY = 20e18;
    /// @dev flat fee per entry, from contracts/params.json airdrop.claimCost.feeBnb
    uint256 public constant FEE_PER_ENTRY = 0.01 ether;
    /// @dev hard cap per wallet from the published rules (5 base + 5 referral)
    uint256 public constant MAX_ENTRIES_PER_WALLET = 10;
    /// @dev 20,000,000 OMC pool = 1,000,000 entries of 20 OMC == 2% of supply
    uint256 public constant MAX_ENTRIES_TOTAL = 1_000_000;

    /* -------------------------------- state ----------------------------- */

    address public immutable token;
    address public immutable ecosystemTreasury;
    address public immutable teamTreasury;
    uint256 public immutable claimOpen;

    address public owner;
    /// @dev Rotatable: the ledger keeps growing while the pool lasts.
    bytes32 public merkleRoot;

    mapping(address => uint256) public claimed;
    uint256 public totalEntriesClaimed;

    uint256 private _entered;

    /* -------------------------------- events ---------------------------- */

    event Claimed(address indexed wallet, uint256 entries, uint256 amount, uint256 fee);
    /// @dev Emitted on the claim that takes the last slot, so an indexer sees the end.
    event PoolDrained(uint256 totalEntries);
    /// @dev Both hashes, so the whole history of the ledger can be replayed.
    event MerkleRootUpdated(bytes32 indexed previousRoot, bytes32 indexed newRoot);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    /* ----------------------------- constructor -------------------------- */

    /**
     * @param token_             mainnet OMC token
     * @param merkleRoot_        root of the first published allocation tree
     * @param ecosystemTreasury_ receives 60% of the BNB fee
     * @param teamTreasury_      receives 40% of the BNB fee
     * @param claimOpen_         2027-01-01 00:00:00 UTC
     * @param owner_             multisig that may rotate the root and later renounce
     */
    constructor(
        address token_,
        bytes32 merkleRoot_,
        address ecosystemTreasury_,
        address teamTreasury_,
        uint256 claimOpen_,
        address owner_
    ) {
        require(token_ != address(0), "OMCA: token");
        require(merkleRoot_ != bytes32(0), "OMCA: root");
        require(ecosystemTreasury_ != address(0), "OMCA: eco treasury");
        require(teamTreasury_ != address(0), "OMCA: team treasury");
        require(claimOpen_ != 0, "OMCA: open");
        require(owner_ != address(0), "OMCA: owner");
        token = token_;
        merkleRoot = merkleRoot_;
        ecosystemTreasury = ecosystemTreasury_;
        teamTreasury = teamTreasury_;
        claimOpen = claimOpen_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    /* ------------------------------ ownership --------------------------- */

    modifier onlyOwner() {
        require(msg.sender == owner, "OMCA: not owner");
        _;
    }

    /**
     * @notice Replace the allocation ledger with a newly generated one.
     * @dev The new root must cover every wallet that can still claim: this is a
     *      full replacement, not a delta. Publishing each root off-chain is what
     *      makes the sequence verifiable, so do it in the same commit.
     */
    function setMerkleRoot(bytes32 newRoot) external onlyOwner {
        require(newRoot != bytes32(0), "OMCA: root");
        require(newRoot != merkleRoot, "OMCA: same root");
        emit MerkleRootUpdated(merkleRoot, newRoot);
        merkleRoot = newRoot;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "OMCA: owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    /// @notice Give up every remaining power, irreversibly. Root rotation ends here.
    function renounceOwnership() external onlyOwner {
        emit OwnershipTransferred(owner, address(0));
        owner = address(0);
    }

    /* -------------------------------- claim ----------------------------- */

    /**
     * @notice Claim all or part of the wallet's frozen entries.
     * @param entries   number of entries to claim now (1 .. frozen balance)
     * @param proof     Merkle proof for keccak256(abi.encodePacked(msg.sender, frozenEntries))
     * @param frozenEntries  the wallet's total frozen entries from the ledger
     */
    function claim(uint256 entries, uint256 frozenEntries, bytes32[] calldata proof)
        external
        payable
        returns (uint256 paid)
    {
        require(_entered == 0, "OMCA: reentrant");
        _entered = 1;

        // Open for good once the window starts; the only way it ends is the pool.
        require(block.timestamp >= claimOpen, "OMCA: not open");
        require(entries > 0, "OMCA: entries");
        require(frozenEntries > 0 && frozenEntries <= MAX_ENTRIES_PER_WALLET, "OMCA: frozen");

        // Prove this wallet's frozen allocation, then bound the claim by it.
        bytes32 leaf = keccak256(abi.encodePacked(msg.sender, frozenEntries));
        require(_verifyProof(leaf, proof), "OMCA: bad proof");

        uint256 already = claimed[msg.sender];
        require(already + entries <= frozenEntries, "OMCA: exceeds frozen");

        // First come, first served: the pool is the deadline.
        require(totalEntriesClaimed + entries <= MAX_ENTRIES_TOTAL, "OMCA: pool empty");

        uint256 fee = entries * FEE_PER_ENTRY;
        require(msg.value == fee, "OMCA: fee");

        // Effects before interactions.
        claimed[msg.sender] = already + entries;
        totalEntriesClaimed += entries;
        paid = entries * PER_ENTRY;

        // 60/40 split, sent as two transfers to the addresses fixed at deploy —
        // never read from a mutable setting. Address(0) is excluded above.
        (bool okEco, ) = ecosystemTreasury.call{value: (fee * 6000) / 10000}("");
        require(okEco, "OMCA: eco transfer");
        (bool okTeam, ) = teamTreasury.call{value: fee - (fee * 6000) / 10000}("");
        require(okTeam, "OMCA: team transfer");

        require(IERC20LikeAirdrop(token).transfer(msg.sender, paid), "OMCA: token transfer");

        emit Claimed(msg.sender, entries, paid, fee);
        if (totalEntriesClaimed == MAX_ENTRIES_TOTAL) {
            emit PoolDrained(MAX_ENTRIES_TOTAL);
        }
        _entered = 0;
    }

    /* -------------------------------- views ----------------------------- */

    /// @notice Entries still claimable by a wallet with a given frozen balance.
    function remaining(address wallet, uint256 frozenEntries) external view returns (uint256) {
        uint256 c = claimed[wallet];
        return frozenEntries > c ? frozenEntries - c : 0;
    }

    /// @notice Slots left in the pool. Reaches 0 exactly once and stays there.
    function poolRemaining() external view returns (uint256) {
        return MAX_ENTRIES_TOTAL - totalEntriesClaimed;
    }

    /* ------------------------------ merkle ------------------------------ */

    /// @dev OpenZeppelin-standard sorted-pair hashing.
    function _verifyProof(bytes32 leaf, bytes32[] calldata proof) internal view returns (bool) {
        bytes32 computed = leaf;
        for (uint256 i = 0; i < proof.length; i++) {
            bytes32 p = proof[i];
            computed = computed <= p
                ? keccak256(abi.encodePacked(computed, p))
                : keccak256(abi.encodePacked(p, computed));
        }
        return computed == merkleRoot;
    }
}
