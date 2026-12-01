// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PropTest} from "./Vm.sol";
import {OMCToken} from "../OMCToken.sol";

/// @title property tests for the mainnet OMC token
contract MainnetTokenPropsTest is PropTest {
    OMCToken token;

    address constant RESERVOIR = address(0x10001);
    address constant DAO = address(0x10002);
    address constant INST = address(0x10003);
    address constant PRIV = address(0x10004);
    address constant AIR = address(0x10005);
    address constant ECO = address(0x10006);
    address constant TEAM = address(0x10007);
    address constant TREASURY = address(0x10008);
    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);

    function setUp() public {
        token = new OMCToken(
            RESERVOIR, DAO, INST, PRIV, AIR, ECO, TEAM, TREASURY
        );
    }

    /* --------------------------- supply invariant ------------------------ */

    function test_supply_isExactlyOneBillion() public view {
        assertEq(token.totalSupply(), 1_000_000_000e18, "wrong total supply");
        assertEq(token.MAX_SUPPLY(), 1_000_000_000e18, "wrong cap");
    }

    function test_allocation_balancesMatchWhitepaper() public view {
        assertEq(token.balanceOf(RESERVOIR), 400_000_000e18, "reservoir");
        assertEq(token.balanceOf(DAO), 100_000_000e18, "dao reserve");
        assertEq(token.balanceOf(INST), 100_000_000e18, "institutional");
        assertEq(token.balanceOf(PRIV), 80_000_000e18, "private");
        assertEq(token.balanceOf(AIR), 20_000_000e18, "airdrop");
        assertEq(token.balanceOf(ECO), 150_000_000e18, "ecosystem");
        assertEq(token.balanceOf(TEAM), 100_000_000e18, "team");
        assertEq(token.balanceOf(TREASURY), 50_000_000e18, "treasury");
    }

    function testFuzz_transfer_conservesSupply(uint96 rawValue) public {
        uint256 value = bound(uint256(rawValue), 0, 400_000_000e18);
        uint256 supplyBefore = token.totalSupply();

        vm.prank(RESERVOIR);
        bool ok = token.transfer(BOB, value);
        assertTrue(ok, "transfer returned false");
        assertEq(token.balanceOf(BOB), value, "recipient wrong");
        assertEq(token.totalSupply(), supplyBefore, "supply changed on transfer");
    }

    function testFuzz_transfer_revertsAboveBalance(uint96 rawValue) public {
        uint256 bal = token.balanceOf(ALICE);
        uint256 value = bound(uint256(rawValue), 1, type(uint96).max);
        assertRevertsAs(
            ALICE,
            address(token),
            abi.encodeWithSelector(OMCToken.transfer.selector, BOB, value),
            "transfer above zero balance did not revert"
        );
        assertEq(bal, 0, "alice should hold nothing");
    }

    /// @dev the fee/slash burn must reduce totalSupply, not just move tokens
    function testFuzz_burn_reducesSupply(uint96 rawValue) public {
        uint256 value = bound(uint256(rawValue), 1, 400_000_000e18);
        uint256 supplyBefore = token.totalSupply();

        vm.prank(RESERVOIR);
        token.burn(value);

        assertEq(token.totalSupply(), supplyBefore - value, "burn did not debit supply");
    }

    function testFuzz_burn_revertsAboveBalance(uint96 rawValue) public {
        uint256 value = bound(uint256(rawValue), 1, type(uint96).max);
        assertRevertsAs(
            ALICE,
            address(token),
            abi.encodeWithSelector(OMCToken.burn.selector, value),
            "burn above balance did not revert"
        );
    }

    /// @dev no mint entry point exists: the only writes are transfer/approve/burn
    function test_noMintFunction() public {
        // A call to a non-existent mint selector must revert.
        assertReverts(
            address(token),
            abi.encodeWithSignature("mint(address,uint256)", BOB, 1e18),
            "unexpected mint function"
        );
    }

    function testFuzz_transferFrom_honorsAllowance(uint96 rawValue) public {
        uint256 value = bound(uint256(rawValue), 1, 400_000_000e18);
        vm.prank(RESERVOIR);
        token.approve(ALICE, value);

        vm.prank(ALICE);
        bool ok = token.transferFrom(RESERVOIR, BOB, value);
        assertTrue(ok, "transferFrom returned false");
        assertEq(token.balanceOf(BOB), value, "recipient wrong");
        assertEq(token.allowance(RESERVOIR, ALICE), 0, "allowance not consumed");
    }

    function test_transferFrom_revertsAboveAllowance() public {
        vm.prank(RESERVOIR);
        token.approve(ALICE, 1e18);
        assertRevertsAs(
            ALICE,
            address(token),
            abi.encodeWithSelector(OMCToken.transferFrom.selector, RESERVOIR, BOB, 2e18),
            "transferFrom above allowance did not revert"
        );
    }
}
