// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Test-only stand-in for OMCAirdrop. Exposes the same public
///      `claimed(address)` getter the referral contract reads.
contract MockClaimed {
    mapping(address => uint256) public claimed;

    function setClaimed(address wallet, uint256 amount) external {
        claimed[wallet] = amount;
    }
}
