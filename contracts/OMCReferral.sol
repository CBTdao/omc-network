// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title  OMC Bonus (OMB) — referral reward token
 * @notice A fixed-supply ERC-20 handed out to the INVITER when a person they
 *         invited actually claims the OMC airdrop on chain.
 *
 * RULES (locked by the token itself, not by off-chain policy)
 * -----------------------------------------------------------
 *   1. Supply is exactly 100,000 OMB, decimals = 0. Minted once in the
 *      constructor to this contract. There is no mint function, no owner
 *      mint path and no upgrade. Transfer is a plain ERC-20 transfer.
 *   2. One reward per INVITEE address. `settled[invitee]` flips on the first
 *      successful reward, so an invitee who claims five days in a row still
 *      earns their inviter exactly one OMB.
 *   3. Two independent conditions must hold before a single OMB moves:
 *        (a) on chain: the airdrop contract reports claimed[invitee] > 0;
 *        (b) off chain: a signature from the designated signer attests that
 *            `inviter` really invited `invitee`.
 *      Either one alone is insufficient.
 *   4. The signer never holds tokens and cannot move them. It only signs
 *      attestations, so a compromised signer cannot mint or drain.
 *   5. The airdrop address and signer are operational parameters and can be
 *      rotated by the owner (the protocol Safe). Supply and the per-invitee
 *      cap can never be changed.
 *
 * SIGNATURE
 * ---------
 *   structHash = keccak256(abi.encodePacked(
 *        block.chainid, address(this), inviter, invitee))
 *   digest     = keccak256(abi.encodePacked(
 *        "\x19Ethereum Signed Message:\n32", structHash))
 *   signature  = 65-byte ECDSA signature over `digest`.
 *   Binding chainid + this address prevents replay on another chain or
 *   another deployment.
 */

interface IERC20Minimal {
    function totalSupply() external view returns (uint256);
    function balanceOf(address who) external view returns (uint256);
    function transfer(address to, uint256 value) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function approve(address spender, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

interface IAirdropClaimed {
    function claimed(address wallet) external view returns (uint256);
}

contract OMCReferral is IERC20Minimal {
    /* ----------------------------- ERC-20 ------------------------------- */
    string public constant name = "OMC Bonus";
    string public constant symbol = "OMB";
    uint8 public constant decimals = 0;
    uint256 public constant MAX_SUPPLY = 100_000;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /* --------------------------- operational ---------------------------- */
    address public owner;
    address public signer;
    IAirdropClaimed public airdrop;

    mapping(address => bool) public settled;
    uint256 public distributed;

    event Rewarded(address indexed inviter, address indexed invitee);
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);
    event AirdropUpdated(address indexed oldAirdrop, address indexed newAirdrop);
    event OwnershipTransferred(address indexed oldOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == owner, "OMB: owner only");
        _;
    }

    constructor(address owner_, address signer_, address airdrop_) {
        require(owner_ != address(0), "OMB: zero owner");
        require(signer_ != address(0), "OMB: zero signer");
        // Hand governance to the protocol Safe at construction time: the
        // disposable deployer EOA never holds a privileged role, not even for
        // one block.
        owner = owner_;
        signer = signer_;
        airdrop = IAirdropClaimed(airdrop_);
        // The entire supply lives here until earned. No other address ever
        // receives an unsolicited balance, and there is no withdrawal path.
        totalSupply = MAX_SUPPLY;
        balanceOf[address(this)] = MAX_SUPPLY;
        emit Transfer(address(0), address(this), MAX_SUPPLY);
    }

    /* ------------------------- standard ERC-20 -------------------------- */
    function transfer(address to, uint256 value) external override returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function approve(address spender, uint256 value) external override returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external override returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "OMB: allowance");
        if (allowed != type(uint256).max) allowance[from][msg.sender] = allowed - value;
        _transfer(from, to, value);
        return true;
    }

    function _transfer(address from, address to, uint256 value) internal {
        require(to != address(0), "OMB: zero to");
        uint256 bal = balanceOf[from];
        require(bal >= value, "OMB: balance");
        unchecked {
            balanceOf[from] = bal - value;
            balanceOf[to] += value;
        }
        emit Transfer(from, to, value);
    }

    /* ---------------------------- rewards ------------------------------- */
    /// @notice Settle one successful referral. Callable by anyone with a
    ///         valid signer attestation; in practice the service submits it.
    /// @return true when a reward was paid, false when this invitee was
    ///         already settled (idempotent batch calls stay cheap).
    function reward(address inviter, address invitee, bytes calldata signature) external returns (bool) {
        return _reward(inviter, invitee, signature);
    }

    /// @notice Batch settlement for the service keeper.
    /// @return paid number of rewards actually transferred in this call.
    function rewardBatch(
        address[] calldata inviters,
        address[] calldata invitees,
        bytes[] calldata signatures
    ) external returns (uint256 paid) {
        require(inviters.length == invitees.length, "OMB: length");
        require(inviters.length == signatures.length, "OMB: length");
        for (uint256 i = 0; i < inviters.length; ++i) {
            if (_reward(inviters[i], invitees[i], signatures[i])) ++paid;
        }
    }

    function _reward(address inviter, address invitee, bytes calldata signature) internal returns (bool) {
        if (settled[invitee]) return false;
        require(inviter != address(0) && invitee != address(0), "OMB: zero addr");
        require(inviter != invitee, "OMB: self invite");
        require(address(airdrop) != address(0), "OMB: airdrop unset");
        require(airdrop.claimed(invitee) > 0, "OMB: not claimed");
        require(distributed < MAX_SUPPLY, "OMB: exhausted");
        require(_recover(_digest(inviter, invitee), signature) == signer, "OMB: bad sig");

        settled[invitee] = true;
        ++distributed;
        _transfer(address(this), inviter, 1);
        emit Rewarded(inviter, invitee);
        return true;
    }

    function _digest(address inviter, address invitee) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encodePacked(block.chainid, address(this), inviter, invitee)
        );
        return keccak256(
            abi.encodePacked("\x19Ethereum Signed Message:\n32", structHash)
        );
    }

    /// @dev 65-byte ECDSA with low-s enforcement (EIP-2) and v normalization.
    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        require(sig.length == 65, "OMB: sig length");
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        require(v == 27 || v == 28, "OMB: sig v");
        require(
            uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0,
            "OMB: sig s"
        );
        return ecrecover(digest, v, r, s);
    }

    /* -------------------------- governance ------------------------------ */
    /// @dev Operational only. Never touches supply, settled or balances.
    function setSigner(address newSigner) external onlyOwner {
        require(newSigner != address(0), "OMB: zero signer");
        emit SignerUpdated(signer, newSigner);
        signer = newSigner;
    }

    function setAirdrop(address newAirdrop) external onlyOwner {
        emit AirdropUpdated(address(airdrop), newAirdrop);
        airdrop = IAirdropClaimed(newAirdrop);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "OMB: zero owner");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
}
