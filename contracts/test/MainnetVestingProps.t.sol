// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PropTest} from "./Vm.sol";
import {OMCToken} from "../OMCToken.sol";
import {OMCVesting} from "../OMCVesting.sol";

/// @title property tests for the mainnet allocation vesting vault
contract MainnetVestingPropsTest is PropTest {
    OMCToken token;
    OMCVesting vault;

    address constant INST = address(0x20001);
    uint256 constant START = 1_767_225_600; // 2027-01-01 00:00:00 UTC (see deployment tool)
    uint256 constant YEAR = 365 days;

    function setUp() public {
        address[] memory holders = new address[](8);
        holders[0] = address(0x10001); // reservoir
        holders[1] = address(0x10002); // DAO = this vault, set below
        holders[2] = address(0x10003); // institutional = this vault
        holders[3] = address(0x10004);
        holders[4] = address(0x10005);
        holders[5] = address(0x10006); // ecosystem = this vault
        holders[6] = address(0x10007); // team = this vault
        holders[7] = address(0x10008);

        // The vault address depends on token deployment order. For tests we
        // deploy a placeholder vault first, then build the real one and fund it.
        OMCVesting.Schedule[] memory empty = new OMCVesting.Schedule[](1);
        empty[0] = OMCVesting.Schedule(INST, 1e18, 0, 0, YEAR, "seed");
        OMCVesting placeholder = new OMCVesting(
            address(0xdead), START, empty
        );
        holders[1] = address(placeholder);
        holders[2] = address(placeholder);
        holders[5] = address(placeholder);
        holders[6] = address(placeholder);

        token = new OMCToken(
            holders[0], holders[1], holders[2], holders[3],
            holders[4], holders[5], holders[6], holders[7]
        );
    }

    function _fundedVault() internal returns (OMCVesting v) {
        OMCVesting.Schedule[] memory s = new OMCVesting.Schedule[](1);
        s[0] = OMCVesting.Schedule(INST, 100_000_000e18, 5_000_000e18, 180 days, 730 days, "institutional");
        v = new OMCVesting(address(token), START, s);
        token.transfer(address(v), 100_000_000e18);
    }

    function test_beforeStart_nothingUnlocked() public {
        OMCVesting v = _fundedVault();
        vm.warp(START - 1);
        assertEq(v.unlocked(0), 0, "unlocked before TGE");
    }

    function test_atStart_tgeUnlocked() public {
        OMCVesting v = _fundedVault();
        vm.warp(START);
        assertEq(v.unlocked(0), 5_000_000e18, "TGE slice wrong");
    }

    function test_duringCliff_stillTgeOnly() public {
        OMCVesting v = _fundedVault();
        vm.warp(START + 179 days);
        assertEq(v.unlocked(0), 5_000_000e18, "cliff released early");
    }

    function test_afterCliff_linearAccrues() public {
        OMCVesting v = _fundedVault();
        // half way through the 730-day linear window
        vm.warp(START + 180 days + 365 days);
        // 5M + (100M-5M)/2 = 52.5M
        assertEq(v.unlocked(0), 52_500_000e18, "linear accrual wrong");
    }

    function test_afterDuration_fullyUnlocked() public {
        OMCVesting v = _fundedVault();
        vm.warp(START + 180 days + 730 days + 1);
        assertEq(v.unlocked(0), 100_000_000e18, "not fully unlocked");
    }

    function test_release_transfersVestedOnly() public {
        OMCVesting v = _fundedVault();
        vm.warp(START + 180 days + 365 days);
        v.release(0);
        assertEq(token.balanceOf(INST), 52_500_000e18, "release amount wrong");
        assertEq(v.released(0), 52_500_000e18, "released counter wrong");
    }

    function test_release_twiceNoDoubleSpend() public {
        OMCVesting v = _fundedVault();
        vm.warp(START + 180 days + 365 days);
        v.release(0);
        assertReverts(
            address(v),
            abi.encodeWithSelector(OMCVesting.release.selector, 0),
            "second release in same block should revert"
        );
    }

    /// @dev the DAO reserve must be unmovable before 2037
    function test_daoReserve_lockedUntil2037() public {
        OMCVesting.Schedule[] memory s = new OMCVesting.Schedule[](1);
        s[0] = OMCVesting.Schedule(INST, 100_000_000e18, 0, 10 * 365 days, 1 days, "dao");
        OMCVesting v = new OMCVesting(address(token), START, s);
        token.transfer(address(v), 100_000_000e18);

        vm.warp(START + 5 * 365 days);
        assertEq(v.unlocked(0), 0, "DAO reserve unlocked too early");
        vm.warp(START + 10 * 365 days + 1 days);
        assertEq(v.unlocked(0), 100_000_000e18, "DAO reserve not unlocked at 2037");
    }
}
