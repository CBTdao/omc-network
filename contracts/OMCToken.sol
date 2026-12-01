// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  Omniverse Compute (OMC) — mainnet BEP-20 token
 * @notice Fixed maximum supply of 1,000,000,000 OMC (18 decimals). The entire
 *         supply is minted once, in the constructor, to the seven published
 *         allocation holders. There is no mint function after deployment and
 *         no owner key: nobody can inflate the supply or freeze a transfer.
 *
 * WHAT THIS IS
 * ------------
 *   - A plain, self-contained ERC-20 (no imports) so it compiles and verifies
 *     from a single file on BscScan.
 *   - The exact ERC-20 surface the already-reviewed OMCStaking and
 *     OMCComputeMarket contracts call: transfer, transferFrom, balanceOf and
 *     burn(uint256). `burn` debits totalSupply(), it is NOT a transfer to a
 *     dead address — the fee burn and slashing burn in the protocol require a
 *     real supply reduction.
 *   - Allocation amounts are public constants, so the published tokenomics
 *     table and the on-chain constructor arguments can be reconciled byte for
 *     byte.
 *
 * WHAT THIS IS NOT
 * ----------------
 *   - It is NOT the tOMC test token. tOMC has a faucet and no price; OMC has a
 *     fixed supply and no faucet.
 *   - It does NOT itself enforce vesting. Investor / team / DAO-reserve slices
 *     are minted to OMCVesting, which enforces their published cliff + linear
 *     schedules; the airdrop slice is minted to the airdrop custodian, which
 *     funds OMCAirdrop once the claim ledger is frozen. See those contracts
 *     and docs/mainnet-access-control.md.
 *   - It carries no admin, pause, blacklist or upgrade path. That is deliberate:
 *     a token with an owner is a token with a single point of failure.
 */
contract OMCToken {
    /* ----------------------------- metadata ----------------------------- */

    string public constant name = "Omniverse Compute";
    string public constant symbol = "OMC";
    uint8 public constant decimals = 18;

    /// @dev absolute hard cap; nothing can ever mint beyond this
    uint256 public constant MAX_SUPPLY = 1_000_000_000e18;

    /* -------------------------- allocation table ------------------------ */
    // Sum = 1,000,000,000e18. Mirrors the whitepaper tokenomics table exactly.

    /// @dev 50% — compute mining / node rewards. 400M flows to the emission
    ///      reservoir that funds OMCStaking's reward pool; 100M is the DAO
    ///      reserve locked until 2037 by OMCVesting.
    uint256 public constant ALLOC_COMPUTE_MINING = 500_000_000e18;
    /// @dev 10% — institutional: 5% at TGE, 6-month cliff, 24 months linear
    uint256 public constant ALLOC_INSTITUTIONAL = 100_000_000e18;
    /// @dev 8% — private: 10% at TGE, 3-month cliff, 18 months linear
    uint256 public constant ALLOC_PRIVATE = 80_000_000e18;
    /// @dev 2% — community airdrop: 100% at claim, held by the airdrop
    ///      custodian until the frozen ledger lets OMCAirdrop be deployed
    uint256 public constant ALLOC_AIRDROP = 20_000_000e18;
    /// @dev 15% — ecosystem & grants: 5% at TGE, 6-month cliff, 36 months linear
    uint256 public constant ALLOC_ECOSYSTEM = 150_000_000e18;
    /// @dev 10% — team: 0% at TGE, 12-month cliff, 24 months linear
    uint256 public constant ALLOC_TEAM = 100_000_000e18;
    /// @dev 5% — treasury & liquidity: 25M at TGE for liquidity, 25M DAO-managed
    uint256 public constant ALLOC_TREASURY = 50_000_000e18;

    /* ------------------------------- state ------------------------------ */

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    /* ------------------------------- events ----------------------------- */

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /* ----------------------------- constructor -------------------------- */

    /**
     * @param computeReservoir_ 400M OMC for staking rewards (multisig-held)
     * @param daoReserveVault_  100M OMC locked to 2037 (OMCVesting)
     * @param institutional_    100M OMC (OMCVesting)
     * @param privateRound_      80M OMC (OMCVesting)
     * @param airdrop_           20M OMC (airdrop custodian, later transferred
     *                          into OMCAirdrop once the ledger is frozen)
     * @param ecosystem_        150M OMC (OMCVesting)
     * @param team_             100M OMC (OMCVesting)
     * @param treasury_          50M OMC (treasury multisig)
     */
    constructor(
        address computeReservoir_,
        address daoReserveVault_,
        address institutional_,
        address privateRound_,
        address airdrop_,
        address ecosystem_,
        address team_,
        address treasury_
    ) {
        require(computeReservoir_ != address(0) &&
                daoReserveVault_ != address(0) &&
                institutional_ != address(0) &&
                privateRound_ != address(0) &&
                airdrop_ != address(0) &&
                ecosystem_ != address(0) &&
                team_ != address(0) &&
                treasury_ != address(0), "OMC: zero allocation");

        // 400M of the 500M mining allocation is the liquid emission reservoir;
        // the other 100M is the DAO reserve that OMCVesting locks until 2037.
        uint256 toReservoir = ALLOC_COMPUTE_MINING - 100_000_000e18;
        _mint(computeReservoir_, toReservoir);
        _mint(daoReserveVault_, 100_000_000e18);
        _mint(institutional_, ALLOC_INSTITUTIONAL);
        _mint(privateRound_, ALLOC_PRIVATE);
        _mint(airdrop_, ALLOC_AIRDROP);
        _mint(ecosystem_, ALLOC_ECOSYSTEM);
        _mint(team_, ALLOC_TEAM);
        _mint(treasury_, ALLOC_TREASURY);

        // If this ever fails the allocation table has drifted from MAX_SUPPLY.
        assert(totalSupply == MAX_SUPPLY);
    }

    /* ------------------------------ ERC-20 ------------------------------ */

    function transfer(address to, uint256 value) external returns (bool) {
        require(to != address(0), "OMC: transfer to zero");
        uint256 fromBal = balanceOf[msg.sender];
        require(fromBal >= value, "OMC: insufficient balance");
        unchecked {
            balanceOf[msg.sender] = fromBal - value;
            balanceOf[to] += value;
        }
        emit Transfer(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        require(to != address(0), "OMC: transfer to zero");
        uint256 fromBal = balanceOf[from];
        require(fromBal >= value, "OMC: insufficient balance");

        uint256 current = allowance[from][msg.sender];
        if (current != type(uint256).max) {
            require(current >= value, "OMC: insufficient allowance");
            unchecked { allowance[from][msg.sender] = current - value; }
        }

        unchecked {
            balanceOf[from] = fromBal - value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    /**
     * @notice Burn tokens from the caller's own balance and debit totalSupply().
     *         OMCStaking and OMCComputeMarket call this for the slashing burn
     *         and the 50% protocol-fee burn. There is no reward for burning.
     */
    function burn(uint256 value) external {
        uint256 bal = balanceOf[msg.sender];
        require(bal >= value, "OMC: burn exceeds balance");
        unchecked {
            balanceOf[msg.sender] = bal - value;
            totalSupply -= value;
        }
        emit Transfer(msg.sender, address(0), value);
    }

    function _mint(address to, uint256 value) internal {
        balanceOf[to] += value;
        totalSupply += value;
        emit Transfer(address(0), to, value);
    }
}
