// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IERC20Minimal {
    function transfer(address to, uint256 value) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

interface IAirdropClaimed {
    function claimed(address wallet) external view returns (uint256);
}

/**
 * OMC Instant Claim
 * -----------------
 * Authorised instant claim for wallets registered after the 2026-12-31 frozen
 * Merkle tree. The frozen tree and OMCAirdrop stay untouched; this contract
 * handles only post-freeze registrations.
 *
 * Same economics as OMCAirdrop:
 *   - 20 OMC per entry, 0.01 BNB flat processing fee per entry (paid by the
 *     claimer in the claim transaction, never waived, not refundable);
 *   - fee split 60% ecosystem / 40% team to the same two immutable treasuries;
 *   - hard cap 10 entries per wallet (5 base + 5 referral), 1,000,000 total.
 *
 * Authorisation: the off-chain signer signs an EIP-712 Claim(wallet, entries,
 * nonce) ticket after the registration API verifies the wallet's signature and
 * DB caps. The user sends the claim transaction themselves and pays the fee
 * and gas. The signer cannot move pool tokens or fees.
 *
 * OMB compatibility: OMCReferral reads IAirdropClaimed(airdrop).claimed(wallet).
 * This contract implements claimed(wallet) as the max of legacy OMCAirdrop
 * claims and instant claims, so one OMB.setAirdrop() call by the protocol Safe
 * covers both the frozen-tree cohort and the post-freeze instant cohort
 * without changing OMB supply, signer, or the 1-per-invitee rule.
 *
 * No owner, no mint, no upgrade, no withdrawal path: pool OMC leaves only via
 * claim(), and every BNB fee is forwarded atomically in the same call.
 */
contract OMCInstantClaim {
    string public constant NAME = "OMC Instant Claim";
    string public constant VERSION = "1";

    address public immutable omc;
    address public immutable legacyAirdrop;
    address public immutable ecosystemTreasury;
    address public immutable teamTreasury;
    address public immutable signer;

    uint256 public constant FEE_PER_ENTRY = 0.01 ether;
    uint256 public constant PER_ENTRY = 20e18;
    uint256 public constant MAX_ENTRIES_PER_WALLET = 10;
    uint256 public constant MAX_ENTRIES_TOTAL = 1_000_000;
    uint256 public constant CLAIM_OPEN = 1798761600; // 2027-01-01 00:00 UTC

    uint256 public totalEntriesClaimed;
    mapping(address => uint256) public instantClaimed;
    mapping(address => uint256) public nonces;

    bytes32 public constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant CLAIM_TYPEHASH =
        keccak256("Claim(address wallet,uint256 entries,uint256 nonce)");

    event Claimed(address indexed wallet, uint256 entries, uint256 amount, uint256 fee);

    constructor(
        address omc_,
        address legacyAirdrop_,
        address ecosystemTreasury_,
        address teamTreasury_,
        address signer_
    ) {
        require(
            omc_ != address(0) &&
            legacyAirdrop_ != address(0) &&
            ecosystemTreasury_ != address(0) &&
            teamTreasury_ != address(0) &&
            signer_ != address(0),
            "OMCI: zero address"
        );
        require(ecosystemTreasury_ != teamTreasury_, "OMCI: same treasury");
        omc = omc_;
        legacyAirdrop = legacyAirdrop_;
        ecosystemTreasury = ecosystemTreasury_;
        teamTreasury = teamTreasury_;
        signer = signer_;
    }

    /** Compatible with OMCReferral.IAirdropClaimed. */
    function claimed(address wallet) external view returns (uint256) {
        uint256 legacy = IAirdropClaimed(legacyAirdrop).claimed(wallet);
        uint256 instant = instantClaimed[wallet];
        return legacy > instant ? legacy : instant;
    }

    function domainSeparator() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                DOMAIN_TYPEHASH,
                keccak256(bytes(NAME)),
                keccak256(bytes(VERSION)),
                block.chainid,
                address(this)
            )
        );
    }

    function claim(uint256 entries, bytes calldata signature)
        external
        payable
        returns (uint256 paid)
    {
        require(block.timestamp >= CLAIM_OPEN, "OMCI: not open");
        require(entries > 0 && entries <= MAX_ENTRIES_PER_WALLET, "OMCI: entries");
        uint256 fee = entries * FEE_PER_ENTRY;
        require(msg.value == fee, "OMCI: fee");
        require(signature.length == 65, "OMCI: bad signature");

        uint256 nonce = nonces[msg.sender];
        bytes32 structHash = keccak256(abi.encode(CLAIM_TYPEHASH, msg.sender, entries, nonce));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator(), structHash));

        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        if (v < 27) v += 27;
        require(ecrecover(digest, v, r, s) == signer, "OMCI: bad signature");

        uint256 already = instantClaimed[msg.sender];
        uint256 legacy = IAirdropClaimed(legacyAirdrop).claimed(msg.sender);
        require(already + entries <= MAX_ENTRIES_PER_WALLET, "OMCI: exceeds wallet cap");
        require(legacy + entries <= MAX_ENTRIES_PER_WALLET, "OMCI: exceeds total cap");
        require(totalEntriesClaimed + entries <= MAX_ENTRIES_TOTAL, "OMCI: pool empty");

        // Effects before interactions.
        nonces[msg.sender] = nonce + 1;
        instantClaimed[msg.sender] = already + entries;
        totalEntriesClaimed += entries;

        uint256 ecoFee = (fee * 6000) / 10000;
        (bool okEco, ) = ecosystemTreasury.call{value: ecoFee}("");
        require(okEco, "OMCI: eco fee transfer");
        (bool okTeam, ) = teamTreasury.call{value: fee - ecoFee}("");
        require(okTeam, "OMCI: team fee transfer");

        paid = entries * PER_ENTRY;
        require(IERC20Minimal(omc).transfer(msg.sender, paid), "OMCI: OMC transfer");
        emit Claimed(msg.sender, entries, paid, fee);
    }
}
