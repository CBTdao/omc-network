// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  Omniverse Compute (OMC) — allocation vesting vault
 * @notice Holds the non-airdrop, non-liquidity token allocations and releases
 *         them on the exact cliff + linear schedules published in the
 *         whitepaper. All schedules are fixed in the constructor: there is no
 *         owner key, no add(), no acceleration path. A single signer cannot
 *         pull these tokens forward.
 *
 * Schedule math
 * -------------
 *   unlocked(t) = tgeUnlocked + (total - tgeUnlocked) * linearElapsed / duration
 *   where linearElapsed = t - start - cliff (floored at 0, capped at duration).
 *   Durations are in seconds; the deployment tool converts the published month
 *   counts before passing them in.
 *
 * WHAT THIS IS NOT
 * ----------------
 *   - Not a staking contract, not a claim contract, not upgradeable.
 *   - Not a promise of price or liquidity: releasing tokens is not selling them.
 */

/// @dev minimal ERC-20 surface the vesting vault needs
interface IERC20LikeVesting {
    function transfer(address to, uint256 value) external returns (bool);
}

contract OMCVesting {
    /* -------------------------------- types ----------------------------- */

    struct Schedule {
        address beneficiary;
        uint256 total;          // total allocation, in wei of OMC
        uint256 tgeUnlocked;    // portion released at TGE (start)
        uint256 cliff;          // seconds after start before linear begins
        uint256 duration;       // linear release window, seconds
        string label;           // e.g. "institutional" — for dashboards
    }

    /* -------------------------------- state ----------------------------- */

    address public immutable token;
    uint256 public immutable start;
    Schedule[] public schedules;

    /* -------------------------------- events ---------------------------- */

    event Released(uint256 indexed index, address indexed beneficiary, uint256 amount);

    /* ----------------------------- constructor -------------------------- */

    /**
     * @param token_      the mainnet OMC token
     * @param start_      TGE timestamp (2027-01-01 00:00:00 UTC)
     * @param schedules_  the five published vesting allocations. The sum of
     *                    their `total` values must equal this vault's token
     *                    balance at deployment (checked off-chain by the
     *                    deployment tool, since the token is deployed first).
     */
    constructor(address token_, uint256 start_, Schedule[] memory schedules_) {
        require(token_ != address(0), "OMCV: token");
        require(start_ > 0, "OMCV: start");
        require(schedules_.length > 0, "OMCV: empty");
        token = token_;
        start = start_;

        for (uint256 i = 0; i < schedules_.length; i++) {
            Schedule memory s = schedules_[i];
            require(s.beneficiary != address(0), "OMCV: beneficiary");
            require(s.total > 0, "OMCV: total");
            require(s.tgeUnlocked <= s.total, "OMCV: tge > total");
            require(s.duration > 0, "OMCV: duration");
            schedules.push(s);
        }
    }

    /* -------------------------------- views ----------------------------- */

    function count() external view returns (uint256) {
        return schedules.length;
    }

    /// @notice Total unlocked by a schedule at the current block time.
    function unlocked(uint256 index) public view returns (uint256) {
        Schedule storage s = schedules[index];
        if (block.timestamp < start) return 0;

        // `released` lives in a parallel array so Schedule stays identical to
        // the constructor input type — see the `released` mapping below.
        uint256 elapsed = block.timestamp - start;
        if (elapsed <= s.cliff) return s.tgeUnlocked;

        uint256 linearElapsed = elapsed - s.cliff;
        if (linearElapsed >= s.duration) return s.total;

        uint256 linearPart = s.total - s.tgeUnlocked;
        return s.tgeUnlocked + (linearPart * linearElapsed) / s.duration;
    }

    /// @dev withdrawn amount per schedule; kept separate from the immutable
    ///      Schedule struct so constructor inputs stay plain ABI values.
    mapping(uint256 => uint256) public released;

    /// @notice Amount currently withdrawable from a schedule.
    function releasable(uint256 index) external view returns (uint256) {
        uint256 u = unlocked(index);
        uint256 r = released[index];
        return u > r ? u - r : 0;
    }

    /* ------------------------------- release ---------------------------- */

    /// @notice Release all currently vested tokens of a schedule to its beneficiary.
    function release(uint256 index) external {
        uint256 u = unlocked(index);
        uint256 r = released[index];
        uint256 amount = u > r ? u - r : 0;
        require(amount > 0, "OMCV: nothing to release");

        // Effects before interaction.
        released[index] = r + amount;
        require(IERC20LikeVesting(token).transfer(schedules[index].beneficiary, amount), "OMCV: transfer");

        emit Released(index, schedules[index].beneficiary, amount);
    }
}
