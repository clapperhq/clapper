// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// 6-decimal USDG stand-in with EIP-2612 permit.
contract MockUSDG {
    string public constant name = "Global Dollar";
    string public constant symbol = "USDG";
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => uint256) public nonces;
    bytes32 public immutable DOMAIN_SEPARATOR;
    bytes32 public constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    constructor() {
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                block.chainid,
                address(this)
            )
        );
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external virtual returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)
        external
    {
        require(block.timestamp <= deadline, "expired");
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                DOMAIN_SEPARATOR,
                keccak256(abi.encode(PERMIT_TYPEHASH, owner, spender, value, nonces[owner]++, deadline))
            )
        );
        address signer = ecrecover(digest, v, r, s);
        require(signer != address(0) && signer == owner, "bad sig");
        allowance[owner][spender] = value;
    }
}

/// Returns false instead of reverting (non-standard ERC20) so SafeTransfer's bool check is exercised.
contract FalseToken {
    function transfer(address, uint256) external pure returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) external pure returns (bool) {
        return false;
    }

    function approve(address, uint256) external pure returns (bool) {
        return false;
    }

    function balanceOf(address) external pure returns (uint256) {
        return 1e6;
    }
}

interface IClaim {
    function claim(uint256 id) external returns (uint256);
}

/// USDG whose transfer to a flagged receiver calls back into the market (reentrancy probe).
contract ReentrantUSDG is MockUSDG {
    address public market;
    address public attacker;
    uint256 public targetId;
    bool public armed;

    function arm(address market_, address attacker_, uint256 id) external {
        market = market_;
        attacker = attacker_;
        targetId = id;
        armed = true;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        if (armed && to == attacker) {
            armed = false;
            IClaim(market).claim(targetId); // must revert with Reentrancy
        }
        return true;
    }
}

/// One Chainlink aggregator for one phase: rounds 1..n.
contract MockPhaseAggregator {
    struct R {
        int256 answer;
        uint256 updatedAt;
    }

    R[] public rounds; // index 0 = round 1
    bool public broken;

    function push(int256 answer, uint256 updatedAt) external returns (uint64) {
        rounds.push(R(answer, updatedAt));
        return uint64(rounds.length);
    }

    function setBroken(bool b) external {
        broken = b;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!broken, "broken");
        R memory r = rounds[rounds.length - 1];
        return (uint80(rounds.length), r.answer, r.updatedAt, r.updatedAt, uint80(rounds.length));
    }

    function getRound(uint64 i) external view returns (int256, uint256) {
        require(!broken && i >= 1 && i <= rounds.length, "No data present");
        R memory r = rounds[i - 1];
        return (r.answer, r.updatedAt);
    }
}

/// Chainlink AggregatorProxy stand-in with phases: roundId = (phaseId << 64) | aggregatorRoundId.
contract MockFeed {
    uint8 public constant decimals = 8;
    string public constant description = "MOCK / USD";
    uint16 public phaseId;
    mapping(uint16 => MockPhaseAggregator) public aggs;

    constructor() {
        _newPhase();
    }

    function _newPhase() internal {
        phaseId++;
        aggs[phaseId] = new MockPhaseAggregator();
    }

    function newPhase() external {
        _newPhase();
    }

    function phaseAggregators(uint16 p) external view returns (address) {
        return address(aggs[p]);
    }

    function push(int256 answer, uint256 updatedAt) external returns (uint80 roundId) {
        uint64 r = aggs[phaseId].push(answer, updatedAt);
        roundId = uint80((uint256(phaseId) << 64) | r);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        (uint80 r, int256 a, uint256 s, uint256 u,) = aggs[phaseId].latestRoundData();
        uint80 rid = uint80((uint256(phaseId) << 64) | r);
        return (rid, a, s, u, rid);
    }

    function getRoundData(uint80 roundId) external view returns (uint80, int256, uint256, uint256, uint80) {
        uint16 p = uint16(roundId >> 64);
        uint64 r = uint64(roundId);
        require(address(aggs[p]) != address(0), "No data present");
        (int256 a, uint256 u) = aggs[p].getRound(r);
        return (roundId, a, u, u, roundId);
    }
}

/// Feed that answers getRoundData with a different roundId (exercises RoundMismatch).
contract LyingFeed {
    function getRoundData(uint80 roundId) external view returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId + 1, 1e8, block.timestamp, block.timestamp, roundId + 1);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, 1e8, block.timestamp, block.timestamp, 1);
    }
}

/// SwapRouter02 stand-in: pulls amountIn of the path's first token and mints `rate` x out of the last one.
contract MockRouter {
    uint256 public rate = 1000;
    bool public reenter;

    function setRate(uint256 r) external {
        rate = r;
    }

    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata p) external payable returns (uint256 out) {
        address tokenIn = address(bytes20(p.path[0:20]));
        address tokenOut = address(bytes20(p.path[p.path.length - 20:]));
        MockUSDG(tokenIn).transferFrom(msg.sender, address(this), p.amountIn);
        out = p.amountIn * rate;
        require(out >= p.amountOutMinimum, "Too little received");
        MockUSDG(tokenOut).mint(p.recipient, out);
        if (reenter) ReserveLike(msg.sender).buyAndBurn(1, 0);
    }

    function setReenter(bool r) external {
        reenter = r;
    }
}

interface ReserveLike {
    function buyAndBurn(uint256, uint256) external returns (uint256);
}
