// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  Omniverse Compute (OMC) — community airdrop claim contract
 * @notice Claims are authorised by a Merkle root built from the frozen
 *         allocation ledger (website/api/_lib/schema.generated.js). Each
 *         wallet may claim at most its frozen `entries` (<= 10). Every entry
 *         costs a flat 0.01 BNB processing fee, paid in the claim transaction
 *         and split 60% ecosystem / 40% team operations to two addresses fixed
 *         in the constructor. The fee is not refundable and is not indexed to
 *         the OMC price.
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
 *     off-chain; this contract only handles the on-chain claim at TGE.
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
    /// @dev 20,000,000 OMC pool = 1,000,000 entries of 20 OMC
    uint256 public constant MAX_ENTRIES_TOTAL = 1_000_000;

    /* -------------------------------- state ----------------------------- */

    address public immutable token;
    bytes32 public immutable merkleRoot;
    address public immutable ecosystemTreasury;
    address public immutable teamTreasury;
    uint256 public immutable claimOpen;
    uint256 public immutable claimClose;

    mapping(address => uint256) public claimed;
    uint256 public totalEntriesClaimed;

    uint256 private _entered;

    /* -------------------------------- events ---------------------------- */

    event Claimed(address indexed wallet, uint256 entries, uint256 amount, uint256 fee);

    /* ----------------------------- constructor -------------------------- */

    /**
     * @param token_             mainnet OMC token
     * @param merkleRoot_        root of the frozen allocation tree
     * @param ecosystemTreasury_ receives 60% of the BNB fee
     * @param teamTreasury_      receives 40% of the BNB fee
     * @param claimOpen_         2027-01-01 00:00:00 UTC
     * @param claimClose_        2027-03-31 23:59:59 UTC
     */
    constructor(
        address token_,
        bytes32 merkleRoot_,
        address ecosystemTreasury_,
        address teamTreasury_,
        uint256 claimOpen_,
        uint256 claimClose_
    ) {
        require(token_ != address(0), "OMCA: token");
        require(merkleRoot_ != bytes32(0), "OMCA: root");
        require(ecosystemTreasury_ != address(0), "OMCA: eco treasury");
        require(teamTreasury_ != address(0), "OMCA: team treasury");
        require(claimClose_ > claimOpen_, "OMCA: window");
        token = token_;
        merkleRoot = merkleRoot_;
        ecosystemTreasury = ecosystemTreasury_;
        teamTreasury = teamTreasury_;
        claimOpen = claimOpen_;
        claimClose = claimClose_;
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

        require(block.timestamp >= claimOpen && block.timestamp <= claimClose, "OMCA: closed");
        require(entries > 0, "OMCA: entries");
        require(frozenEntries > 0 && frozenEntries <= MAX_ENTRIES_PER_WALLET, "OMCA: frozen");

        // Prove this wallet's frozen allocation, then bound the claim by it.
        bytes32 leaf = keccak256(abi.encodePacked(msg.sender, frozenEntries));
        require(_verifyProof(leaf, proof), "OMCA: bad proof");

        uint256 already = claimed[msg.sender];
        require(already + entries <= frozenEntries, "OMCA: exceeds frozen");

        // First come, first served: the pool cannot over-issue.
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
        _entered = 0;
    }

    /* -------------------------------- views ----------------------------- */

    /// @notice Entries still claimable by a wallet with a given frozen balance.
    function remaining(address wallet, uint256 frozenEntries) external view returns (uint256) {
        uint256 c = claimed[wallet];
        return frozenEntries > c ? frozenEntries - c : 0;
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
