// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ClapperMarkets} from "../src/ClapperMarkets.sol";
import {ClapperFeeReserve} from "../src/ClapperFeeReserve.sol";
import {IERC20, IFeed, ISwapRouter02} from "../src/Interfaces.sol";

/// Runs against a fork of Robinhood Chain mainnet with the real Chainlink feeds and real USDG.
/// Needs the read-only mainnet proxy: `node scripts/rpc-proxy.mjs 8561`, then `FORK_RPC=http://127.0.0.1:8561 forge test`.
/// Skipped when FORK_RPC is not set.
contract ForkRealFeedsTest is Test {
    address constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address constant ROUTER = 0xCaf681a66D020601342297493863E78C959E5cb2;
    address constant NVDA = 0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15;
    address constant BTC = 0xa2c5184bF03d373Dc9dE4876eb4Bce595B460251;

    ClapperMarkets mk;
    ClapperFeeReserve reserve;
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    bool noFork;

    function setUp() public {
        string memory url = vm.envOr("FORK_RPC", string(""));
        if (bytes(url).length == 0) {
            noFork = true;
            return;
        }
        vm.createSelectFork(url);
        reserve = new ClapperFeeReserve(IERC20(USDG), ISwapRouter02(ROUTER));
        address[] memory fs = new address[](2);
        fs[0] = NVDA;
        fs[1] = BTC;
        mk = new ClapperMarkets(IERC20(USDG), address(reserve), fs);
        deal(USDG, alice, 1_000e6);
        deal(USDG, bob, 1_000e6);
        vm.prank(alice);
        IERC20(USDG).approve(address(mk), type(uint256).max);
        vm.prank(bob);
        IERC20(USDG).approve(address(mk), type(uint256).max);
    }

    /// Replays a real settle: market created before an existing round, settled with that exact round.
    function _replay(address feed) internal {
        IFeed f = IFeed(feed);
        (uint80 latest, int256 price,, uint256 at,) = f.latestRoundData();
        (,,, uint256 prevAt,) = f.getRoundData(latest - 1);
        uint64 settleTime = uint64(prevAt + 1); // the latest round is the first one at/after this time
        vm.warp(settleTime - 2 hours);
        uint256 id = mk.createMarket(feed, ClapperMarkets.Kind.ABOVE, price, 0, settleTime - 1 hours, settleTime);
        vm.prank(alice);
        mk.stake(id, true, 30e6);
        vm.prank(bob);
        mk.stake(id, false, 70e6);
        vm.warp(at + 1);
        if (latest > 1) {
            vm.expectRevert(ClapperMarkets.RoundBeforeSettle.selector);
            mk.settle(id, latest - 1);
        }
        mk.settle(id, latest);
        ClapperMarkets.Market memory m = mk.getMarket(id);
        assertEq(uint8(m.state), uint8(ClapperMarkets.State.SETTLED));
        assertTrue(m.outcomeYes); // price >= strike where strike == the round's own answer
        assertEq(m.settlePrice, price);
        assertEq(IERC20(USDG).balanceOf(address(reserve)), 2e6);
        vm.prank(alice);
        assertEq(mk.claim(id), 98e6);
    }

    function test_fork_settleOnRealNvdaRound() public {
        vm.skip(noFork);
        _replay(NVDA);
    }

    function test_fork_settleOnRealBtcRound() public {
        vm.skip(noFork);
        _replay(BTC);
    }

    function test_fork_moveUpReadsRealOpen() public {
        vm.skip(noFork);
        (uint80 rid, int256 price,, uint256 at,) = IFeed(NVDA).latestRoundData();
        vm.warp(at + 60);
        uint256 id = mk.createMarket(
            NVDA, ClapperMarkets.Kind.MOVE_UP, int256(uint256(rid)), 100, uint64(at + 2 hours), uint64(at + 3 hours)
        );
        assertEq(mk.getMarket(id).a, price);
    }
}
