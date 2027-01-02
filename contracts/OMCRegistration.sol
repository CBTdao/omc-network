// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface IERC20Minimal {
    function transfer(address to, uint256 value) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/**
 * OMC Allocation Registration
 * ---------------------------
 * Paid allocation registration with a single unified distribution batch.
 * The frozen Merkle tree (OMCAirdrop) and OMCInstantClaim stay untouched;
 * this contract handles the new "Allocation Registration" cohort only.
 *
 * Economics — identical to OMCAirdrop / OMCInstantClaim:
 *   - 0.01 BNB per entry, 20 OMC per entry;
 *   - 1 to 100 entries per wallet, 10,000 entries in this first batch;
 *   - fee split 60% ecosystem / 40% team to the same two immutable treasuries;
 *   - registration window 2027-01-01 00:00 UTC to 2027-04-02 23:59:59 UTC+8.
 *
 * Authorization: the off-chain signer signs an EIP-712 Register(wallet,
 * entries, nonce) ticket after the registration API verifies caps and rate
 * limits. The user sends register() themselves and pays the fee and gas.
 * No token leaves this contract during registration: the OMC is held here
 * until the protocol Safe calls settle() on the unified distribution date.
 *
 * The signer cannot move pool tokens or fees. Only the owner (protocol Safe)
 * can call settle(), and settle() is idempotent per wallet.
 */
contract OMCRegistration {
    string public constant NAME = "OMC Allocation Registration";
    string public constant VERSION = "1";

    address public immutable omc;
    address public immutable ecosystemTreasury;
    address public immutable teamTreasury;
    address public immutable signer;

    uint256 public constant FEE_PER_ENTRY = 0.01 ether;
    uint256 public constant PER_ENTRY = 20e18;
    uint256 public constant MIN_ENTRIES = 1;
    uint256 public constant MAX_ENTRIES_PER_WALLET = 100;
    uint256 public constant MAX_ENTRIES_TOTAL = 10_000;
    uint256 public constant REGISTRATION_OPEN = 1798761600;  // 2027-01-01 00:00 UTC
    uint256 public constant REGISTRATION_CLOSE = 1806681599; // 2027-04-02 23:59:59 UTC+8

    address public owner;
    uint256 public totalRegistered;
    uint256 public totalSettled;
    mapping(address => uint256) public registered;
    mapping(address => uint256) public settled;
    mapping(address => uint256) public nonces;

    bytes32 public constant DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 public constant REGISTER_TYPEHASH =
        keccak256("Register(address wallet,uint256 entries,uint256 nonce)");

    event Registered(address indexed wallet, uint256 entries, uint256 amount, uint256 fee);
    event Settled(address indexed wallet, uint256 entries, uint256 amount);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "OMCR: owner");
        _;
    }

    constructor(
        address omc_,
        address ecosystemTreasury_,
        address teamTreasury_,
        address signer_,
        address owner_
    ) {
        require(
            omc_ != address(0) &&
            ecosystemTreasury_ != address(0) &&
            teamTreasury_ != address(0) &&
            signer_ != address(0) &&
            owner_ != address(0),
            "OMCR: zero address"
        );
        require(ecosystemTreasury_ != teamTreasury_, "OMCR: same treasury");
        omc = omc_;
        ecosystemTreasury = ecosystemTreasury_;
        teamTreasury = teamTreasury_;
        signer = signer_;
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "OMCR: zero address");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    /** Entries locked for a wallet (compatible with OMCReferral.IAirdropClaimed). */
    function claimed(address wallet) external view returns (uint256) {
        return registered[wallet];
    }

    function pending(address wallet) external view returns (uint256) {
        uint256 r = registered[wallet];
        uint256 s = settled[wallet];
        return r > s ? r - s : 0;
    }

    function entriesRemaining() external view returns (uint256) {
        return MAX_ENTRIES_TOTAL - totalRegistered;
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

    function register(uint256 entries, bytes calldata signature)
        external
        payable
        returns (uint256 locked)
    {
        require(block.timestamp >= REGISTRATION_OPEN, "OMCR: not open");
        require(block.timestamp <= REGISTRATION_CLOSE, "OMCR: closed");
        require(entries >= MIN_ENTRIES && entries <= MAX_ENTRIES_PER_WALLET, "OMCR: entries");
        uint256 fee = entries * FEE_PER_ENTRY;
        require(msg.value == fee, "OMCR: fee");
        require(signature.length == 65, "OMCR: bad signature");

        uint256 nonce = nonces[msg.sender];
        bytes32 structHash = keccak256(abi.encode(REGISTER_TYPEHASH, msg.sender, entries, nonce));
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
        require(ecrecover(digest, v, r, s) == signer, "OMCR: bad signature");

        require(registered[msg.sender] + entries <= MAX_ENTRIES_PER_WALLET, "OMCR: exceeds wallet cap");
        require(totalRegistered + entries <= MAX_ENTRIES_TOTAL, "OMCR: batch full");

        // Effects before interactions.
        nonces[msg.sender] = nonce + 1;
        registered[msg.sender] += entries;
        totalRegistered += entries;

        uint256 ecoFee = (fee * 6000) / 10000;
        (bool okEco, ) = ecosystemTreasury.call{value: ecoFee}("");
        require(okEco, "OMCR: eco fee transfer");
        (bool okTeam, ) = teamTreasury.call{value: fee - ecoFee}("");
        require(okTeam, "OMCR: team fee transfer");

        locked = entries * PER_ENTRY;
        emit Registered(msg.sender, entries, locked, fee);
    }

    /** Unified distribution: pay every wallet's outstanding entries once. Idempotent. */
    function settle(address[] calldata wallets) external onlyOwner {
        for (uint256 i = 0; i < wallets.length; i++) {
            address w = wallets[i];
            uint256 r = registered[w];
            uint256 s = settled[w];
            if (r <= s) continue;
            uint256 due = r - s;
            settled[w] = r;
            totalSettled += due;
            uint256 amount = due * PER_ENTRY;
            require(IERC20Minimal(omc).transfer(w, amount), "OMCR: OMC transfer");
            emit Settled(w, due, amount);
        }
    }
}
