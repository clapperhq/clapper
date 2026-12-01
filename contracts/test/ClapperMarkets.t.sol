// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ClapperMarkets} from "../src/ClapperMarkets.sol";
import {ClapperFeeReserve} from "../src/ClapperFeeReserve.sol";
import {IERC20, ISwapRouter02, SafeTransfer} from "../src/Interfaces.sol";
import {MockUSDG, MockFeed, ReentrantUSDG, LyingFeed, FalseToken, MockRouter} from "./Mocks.sol";

contract ClapperMarketsTest is Test {
    MockUSDG usdg;
    MockFeed feed;
    ClapperFeeReserve reserve;
    ClapperMarkets mk;

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address keeper = makeAddr("keeper");

    uint64 constant T0 = 1_800_000_000;
    int256 constant P = 150e8; // 150.00 with 8 decimals

    function setUp() public {
        vm.warp(T0);
        usdg = new MockUSDG();
        feed = new MockFeed();
        feed.push(P, T0 - 60);
        reserve = new ClapperFeeReserve(IERC20(address(usdg)), ISwapRouter02(address(new MockRouter())));
        address[] memory fs = new address[](2);
        fs[0] = address(feed);
        fs[1] = address(feed); // duplicate is ignored
        mk = new ClapperMarkets(IERC20(address(usdg)), address(reserve), fs);
        address[4] memory users = [alice, bob, carol, keeper];
        for (uint256 i; i < 4; ++i) {
            address u = users[i];
            usdg.mint(u, 1_000_000e6);
            vm.prank(u);
            usdg.approve(address(mk), type(uint256).max);
        }
    }

    // ---------------------------------------------------------------- helpers

    function _above(int256 strike) internal returns (uint256) {
        return mk.createMarket(address(feed), ClapperMarkets.Kind.ABOVE, strike, 0, T0 + 1 hours, T0 + 2 hours);
    }

    function _stake(address u, uint256 id, bool yes, uint256 amt) internal {
        vm.prank(u);
        mk.stake(id, yes, amt);
    }

    function _ringAt(uint256 id, int256 price, uint256 at) internal returns (uint80 rid) {
        rid = feed.push(price, at);
        vm.warp(at > block.timestamp ? at : block.timestamp);
        vm.prank(keeper);
        mk.settle(id, rid);
    }

    // ---------------------------------------------------------------- constructor

    function test_constructor_rejectsZero() public {
        address[] memory fs = new address[](1);
        fs[0] = address(feed);
        vm.expectRevert(ClapperMarkets.ZeroAddress.selector);
        new ClapperMarkets(IERC20(address(0)), address(reserve), fs);
        vm.expectRevert(ClapperMarkets.ZeroAddress.selector);
        new ClapperMarkets(IERC20(address(usdg)), address(0), fs);
        vm.expectRevert(ClapperMarkets.ZeroAddress.selector);
        new ClapperMarkets(IERC20(address(usdg)), address(reserve), new address[](0));
        fs[0] = address(0);
        vm.expectRevert(ClapperMarkets.ZeroAddress.selector);
        new ClapperMarkets(IERC20(address(usdg)), address(reserve), fs);
    }

    function test_constructor_dedupesFeeds() public view {
        assertEq(mk.feedCount(), 1);
        assertEq(mk.feeds()[0], address(feed));
        assertTrue(mk.isFeed(address(feed)));
    }

    // ---------------------------------------------------------------- create

    function test_create_rejectsUnlistedFeed() public {
        vm.expectRevert(ClapperMarkets.NotAllowedFeed.selector);
        mk.createMarket(address(0xBEEF), ClapperMarkets.Kind.ABOVE, P, 0, T0 + 1 hours, T0 + 2 hours);
    }

    function test_create_templateTimes() public {
        ClapperMarkets.Kind k = ClapperMarkets.Kind.ABOVE;
        vm.expectRevert(ClapperMarkets.BadTimes.selector); // lock in the past
        mk.createMarket(address(feed), k, P, 0, T0, T0 + 2 hours);
        vm.expectRevert(ClapperMarkets.BadTimes.selector); // lock == settle
        mk.createMarket(address(feed), k, P, 0, T0 + 2 hours, T0 + 2 hours);
        vm.expectRevert(ClapperMarkets.BadTimes.selector); // shorter than MIN_DURATION
        mk.createMarket(address(feed), k, P, 0, T0 + 10 minutes, T0 + 59 minutes);
        vm.expectRevert(ClapperMarkets.BadTimes.selector); // longer than MAX_DURATION
        mk.createMarket(address(feed), k, P, 0, T0 + 1 hours, T0 + 36 days);
        uint256 id = mk.createMarket(address(feed), k, P, 0, T0 + 1, T0 + 1 hours); // exact minimum is fine
        assertEq(id, 0);
    }

    function test_create_paramChecks() public {
        vm.expectRevert(ClapperMarkets.BadParams.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.ABOVE, 0, 0, T0 + 1 hours, T0 + 2 hours);
        vm.expectRevert(ClapperMarkets.BadParams.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, 1, 0, T0 + 1 hours, T0 + 2 hours);
        vm.expectRevert(ClapperMarkets.BadParams.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, 1, 5001, T0 + 1 hours, T0 + 2 hours);
        vm.expectRevert(ClapperMarkets.BadParams.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.RANGE, 0, P, T0 + 1 hours, T0 + 2 hours);
        vm.expectRevert(ClapperMarkets.BadParams.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.RANGE, P, P, T0 + 1 hours, T0 + 2 hours);
    }

    function test_create_aboveIgnoresB() public {
        uint256 id = mk.createMarket(address(feed), ClapperMarkets.Kind.ABOVE, P, 777, T0 + 1 hours, T0 + 2 hours);
        assertEq(mk.getMarket(id).b, 0);
        assertEq(mk.getMarket(id).creator, address(this));
        assertEq(mk.marketCount(), 1);
    }

    function _latest() internal view returns (int256) {
        (uint80 rid,,,,) = feed.latestRoundData();
        return int256(uint256(rid));
    }

    function test_create_moveUpReadsOpenPrice() public {
        int256 rid = _latest();
        uint256 id = mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, rid, 100, T0 + 1 hours, T0 + 2 hours);
        ClapperMarkets.Market memory m = mk.getMarket(id);
        assertEq(m.a, P);
        assertEq(m.b, 100);
        assertEq(uint256(m.openRound), uint256(rid));
    }

    function test_create_moveUpRoundCurrentAtCreation() public {
        int256 old = _latest();
        feed.push(P + 5e8, T0 + 10 minutes); // published later than "now": old round is still current
        uint256 id = mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, old, 100, T0 + 1 hours, T0 + 2 hours);
        assertEq(mk.getMarket(id).a, P);
        vm.warp(T0 + 10 minutes); // now the newer round is out: the old one is no longer current
        vm.expectRevert(ClapperMarkets.NotCurrentRound.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, old, 100, T0 + 1 hours, T0 + 2 hours);
        int256 future = _latest();
        vm.warp(T0 + 5 minutes);
        vm.expectRevert(ClapperMarkets.StaleOpenPrice.selector); // round from the future relative to block time
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, future, 100, T0 + 1 hours, T0 + 2 hours);
    }

    function test_create_moveUpRejectsOtherPhaseAndMismatch() public {
        int256 old = _latest();
        feed.newPhase();
        feed.push(P, T0 - 1);
        vm.expectRevert(ClapperMarkets.NotCurrentRound.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, old, 100, T0 + 1 hours, T0 + 2 hours);
        LyingFeed liar = new LyingFeed();
        address[] memory fs = new address[](1);
        fs[0] = address(liar);
        ClapperMarkets m2 = new ClapperMarkets(IERC20(address(usdg)), address(reserve), fs);
        vm.mockCall(address(liar), abi.encodeWithSignature("phaseId()"), abi.encode(uint16(0)));
        vm.expectRevert(ClapperMarkets.RoundMismatch.selector);
        m2.createMarket(address(liar), ClapperMarkets.Kind.MOVE_UP, 5, 100, T0 + 1 hours, T0 + 2 hours);
    }

    function test_create_moveUpRejectsStaleOrBadOpen() public {
        vm.expectRevert(ClapperMarkets.BadParams.selector); // round id must be positive
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, 0, 100, T0 + 1 hours, T0 + 2 hours);
        vm.expectRevert(ClapperMarkets.BadParams.selector); // round id must fit uint80
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, int256(uint256(1) << 80), 100, T0 + 1 hours, T0 + 2 hours);
        vm.warp(T0 + 4 days + 1);
        int256 r = _latest();
        vm.expectRevert(ClapperMarkets.StaleOpenPrice.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, r, 100, T0 + 5 days, T0 + 6 days);
        feed.push(0, block.timestamp);
        r = _latest();
        vm.expectRevert(ClapperMarkets.StaleOpenPrice.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, r, 100, T0 + 5 days, T0 + 6 days);
        feed.push(P, 0);
        r = _latest();
        vm.expectRevert(ClapperMarkets.StaleOpenPrice.selector);
        mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, r, 100, T0 + 5 days, T0 + 6 days);
    }

    // ---------------------------------------------------------------- stake

    function test_stake_updatesPoolsAndEmits() public {
        uint256 id = _above(P);
        vm.expectEmit(true, true, false, true);
        emit ClapperMarkets.Staked(id, alice, true, 10e6, 10e6, 0);
        _stake(alice, id, true, 10e6);
        _stake(bob, id, false, 30e6);
        _stake(alice, id, false, 1e6);
        ClapperMarkets.Market memory m = mk.getMarket(id);
        assertEq(m.yesPool, 10e6);
        assertEq(m.noPool, 31e6);
        (uint256 y, uint256 n, bool c) = mk.positions(id, alice);
        assertEq(y, 10e6);
        assertEq(n, 1e6);
        assertFalse(c);
        assertEq(mk.totalStaked(), 41e6);
        assertEq(usdg.balanceOf(address(mk)), 41e6);
    }

    function test_stake_rejects() public {
        uint256 id = _above(P);
        vm.expectRevert(ClapperMarkets.UnknownMarket.selector);
        _stake(alice, 9, true, 1e6);
        vm.expectRevert(ClapperMarkets.StakeTooSmall.selector);
        _stake(alice, id, true, 99_999);
        vm.warp(T0 + 1 hours); // exactly lockTime
        vm.expectRevert(ClapperMarkets.Locked.selector);
        _stake(alice, id, true, 1e6);
    }

    function test_stake_afterVoidIsClosed() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        vm.warp(T0 + 1 hours);
        mk.settle(id, 0); // one-sided -> void
        vm.expectRevert(ClapperMarkets.MarketClosed.selector);
        _stake(alice, id, true, 1e6);
    }

    function test_stakeWithPermit() public {
        uint256 id = _above(P);
        (address dave, uint256 pk) = makeAddrAndKey("dave");
        usdg.mint(dave, 5e6);
        uint256 deadline = T0 + 1 days;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                usdg.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(usdg.PERMIT_TYPEHASH(), dave, address(mk), 5e6, 0, deadline))
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        vm.prank(dave);
        mk.stakeWithPermit(id, false, 5e6, deadline, v, r, s);
        assertEq(mk.getMarket(id).noPool, 5e6);
        // replayed permit fails inside (nonce used) but is ignored; allowance is spent so stake reverts
        vm.prank(dave);
        vm.expectRevert(SafeTransfer.TransferFailed.selector);
        mk.stakeWithPermit(id, false, 5e6, deadline, v, r, s);
    }

    function test_stakeWithPermit_badPermitFallsBackToAllowance() public {
        uint256 id = _above(P);
        vm.prank(alice);
        mk.stakeWithPermit(id, true, 2e6, 0, 27, bytes32(0), bytes32(0));
        assertEq(mk.getMarket(id).yesPool, 2e6);
    }

    // ---------------------------------------------------------------- settle

    function test_settle_tooEarly() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        uint80 rid = feed.push(P, T0 + 2 hours);
        vm.warp(T0 + 2 hours - 1);
        vm.expectRevert(ClapperMarkets.TooEarly.selector);
        mk.settle(id, rid);
    }

    function test_settle_roundExactlyAtSettleTime() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 10e6);
        _stake(bob, id, false, 10e6);
        feed.push(P - 1, T0 + 2 hours - 1); // previous round just before
        uint80 rid = feed.push(P, T0 + 2 hours); // strike equals price -> YES
        vm.warp(T0 + 2 hours);
        vm.expectEmit(true, false, false, true);
        emit ClapperMarkets.Settled(id, rid, P, T0 + 2 hours, true, 0.4e6, keeper);
        vm.prank(keeper);
        mk.settle(id, rid);
        ClapperMarkets.Market memory m = mk.getMarket(id);
        assertEq(uint8(m.state), uint8(ClapperMarkets.State.SETTLED));
        assertTrue(m.outcomeYes);
        assertEq(m.settleRound, rid);
        assertEq(m.settlePrice, P);
        assertEq(m.settleUpdatedAt, T0 + 2 hours);
        assertEq(usdg.balanceOf(address(reserve)), 0.4e6); // 2% of 20
        assertEq(mk.totalFees(), 0.4e6);
        assertEq(mk.settledCount(), 1);
    }

    function test_settle_roundBeforeSettleTimeRejected() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        uint80 early = feed.push(P, T0 + 2 hours - 1);
        vm.warp(T0 + 3 hours);
        vm.expectRevert(ClapperMarkets.RoundBeforeSettle.selector);
        mk.settle(id, early);
    }

    function test_settle_notFirstRoundRejected() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        uint80 first = feed.push(P, T0 + 2 hours + 5);
        uint80 second = feed.push(P + 1, T0 + 2 hours + 10);
        vm.warp(T0 + 3 hours);
        vm.expectRevert(ClapperMarkets.NotFirstRound.selector);
        mk.settle(id, second);
        mk.settle(id, first);
        vm.expectRevert(ClapperMarkets.MarketClosed.selector);
        mk.settle(id, first);
    }

    function test_settle_unknownRoundReverts() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        vm.warp(T0 + 3 hours);
        vm.expectRevert(bytes("No data present"));
        mk.settle(id, uint80((uint256(1) << 64) | 99));
    }

    function test_settle_prevRoundUnreadable() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        uint80 rid = feed.push(P, T0 + 2 hours);
        vm.warp(T0 + 3 hours);
        // getRoundData(rid) answers but rid-1 is unreadable: mock the single call to revert
        vm.mockCallRevert(address(feed), abi.encodeCall(MockFeed.getRoundData, (rid - 1)), "gone");
        vm.expectRevert(ClapperMarkets.PrevRoundUnreadable.selector);
        mk.settle(id, rid);
    }

    function test_settle_phaseChange_firstRoundOfNewPhase() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 3e6);
        feed.push(P, T0 + 2 hours - 30); // last round of phase 1, before settle
        feed.newPhase();
        uint80 rid = feed.push(P - 1, T0 + 2 hours + 30); // round 1 of phase 2
        assertEq(uint64(rid), 1);
        assertEq(uint16(rid >> 64), 2);
        vm.warp(T0 + 3 hours);
        mk.settle(id, rid);
        assertFalse(mk.getMarket(id).outcomeYes);
    }

    function test_settle_phaseChange_prevPhaseLateRejected() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        feed.push(P, T0 + 2 hours + 1); // phase 1 already had a round after settleTime
        feed.newPhase();
        uint80 rid = feed.push(P, T0 + 2 hours + 30);
        vm.warp(T0 + 3 hours);
        vm.expectRevert(ClapperMarkets.NotFirstRound.selector);
        mk.settle(id, rid);
    }

    function test_settle_phaseChange_prevPhaseUnreadable() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        feed.aggs(1).setBroken(true);
        feed.newPhase();
        uint80 rid = feed.push(P, T0 + 2 hours + 30);
        vm.warp(T0 + 3 hours);
        vm.expectRevert(ClapperMarkets.PrevRoundUnreadable.selector);
        mk.settle(id, rid);
    }

    function test_settle_phaseChange_missingPrevAggregatorTreatedAsFirst() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        feed.newPhase();
        uint80 rid = feed.push(P, T0 + 2 hours + 30);
        vm.mockCall(address(feed), abi.encodeCall(MockFeed.phaseAggregators, (uint16(1))), abi.encode(address(0)));
        vm.warp(T0 + 3 hours);
        mk.settle(id, rid);
        assertEq(uint8(mk.getMarket(id).state), uint8(ClapperMarkets.State.SETTLED));
    }

    function test_settle_veryFirstRoundOfFeed() public {
        MockFeed fresh = new MockFeed();
        address[] memory fs = new address[](1);
        fs[0] = address(fresh);
        ClapperMarkets m2 = new ClapperMarkets(IERC20(address(usdg)), address(reserve), fs);
        uint256 id = m2.createMarket(address(fresh), ClapperMarkets.Kind.ABOVE, P, 0, T0 + 1 hours, T0 + 2 hours);
        vm.prank(alice);
        usdg.approve(address(m2), type(uint256).max);
        vm.prank(bob);
        usdg.approve(address(m2), type(uint256).max);
        vm.prank(alice);
        m2.stake(id, true, 1e6);
        vm.prank(bob);
        m2.stake(id, false, 1e6);
        uint80 rid = fresh.push(P + 1, T0 + 2 hours + 1); // round 1 of phase 1, nothing before it
        vm.warp(T0 + 3 hours);
        m2.settle(id, rid);
        assertTrue(m2.getMarket(id).outcomeYes);
    }

    function test_settle_roundMismatch() public {
        LyingFeed liar = new LyingFeed();
        address[] memory fs = new address[](1);
        fs[0] = address(liar);
        ClapperMarkets m2 = new ClapperMarkets(IERC20(address(usdg)), address(reserve), fs);
        uint256 id = m2.createMarket(address(liar), ClapperMarkets.Kind.ABOVE, P, 0, T0 + 1 hours, T0 + 2 hours);
        vm.prank(alice);
        usdg.approve(address(m2), type(uint256).max);
        vm.prank(bob);
        usdg.approve(address(m2), type(uint256).max);
        vm.prank(alice);
        m2.stake(id, true, 1e6);
        vm.prank(bob);
        m2.stake(id, false, 1e6);
        vm.warp(T0 + 3 hours);
        vm.expectRevert(ClapperMarkets.RoundMismatch.selector);
        m2.settle(id, 5);
    }

    function test_settle_lateRoundVoids() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 4e6);
        _stake(bob, id, false, 6e6);
        uint80 rid = feed.push(P, T0 + 2 hours + 6 hours + 1);
        vm.warp(T0 + 9 hours);
        vm.expectEmit(true, false, false, true);
        emit ClapperMarkets.Voided(id, ClapperMarkets.VoidReason.STALE_FEED, address(this));
        mk.settle(id, rid);
        assertEq(uint8(mk.getMarket(id).state), uint8(ClapperMarkets.State.VOID));
        assertEq(mk.voidCount(), 1);
        assertEq(usdg.balanceOf(address(reserve)), 0); // no fee on void
        vm.prank(alice);
        assertEq(mk.claim(id), 4e6);
        vm.prank(bob);
        assertEq(mk.claim(id), 6e6);
    }

    function test_settle_roundAtEdgeOfStaleWindowCounts() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        _ringAt(id, P, T0 + 2 hours + 6 hours);
        assertEq(uint8(mk.getMarket(id).state), uint8(ClapperMarkets.State.SETTLED));
    }

    function test_settle_badAnswerVoids() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        _ringAt(id, 0, T0 + 2 hours + 10);
        assertEq(uint8(mk.getMarket(id).voidReason), uint8(ClapperMarkets.VoidReason.BAD_ANSWER));
    }

    function test_settle_oneSidedVoidsAtLock() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 3e6);
        _stake(bob, id, true, 2e6);
        vm.warp(T0 + 1 hours - 1);
        vm.expectRevert(ClapperMarkets.TooEarly.selector); // before lock the one-sided path is closed
        mk.settle(id, 0);
        vm.warp(T0 + 1 hours);
        mk.settle(id, 0);
        assertEq(uint8(mk.getMarket(id).voidReason), uint8(ClapperMarkets.VoidReason.ONE_SIDED));
        vm.prank(alice);
        assertEq(mk.claim(id), 3e6);
        vm.prank(bob);
        assertEq(mk.claim(id), 2e6);
        assertEq(usdg.balanceOf(address(mk)), 0);
    }

    function test_settle_emptyMarketVoids() public {
        uint256 id = _above(P);
        vm.warp(T0 + 1 hours);
        mk.settle(id, 0);
        assertEq(uint8(mk.getMarket(id).state), uint8(ClapperMarkets.State.VOID));
    }

    function test_settle_noSideOnlyVoids() public {
        uint256 id = _above(P);
        _stake(bob, id, false, 2e6);
        vm.warp(T0 + 1 hours);
        mk.settle(id, 0);
        assertEq(uint8(mk.getMarket(id).voidReason), uint8(ClapperMarkets.VoidReason.ONE_SIDED));
    }

    // ---------------------------------------------------------------- outcomes per kind

    function test_kind_moveUp() public {
        uint256 id = mk.createMarket(address(feed), ClapperMarkets.Kind.MOVE_UP, _latest(), 200, T0 + 1 hours, T0 + 2 hours);
        assertTrue(mk.wouldBeYes(id, 153e8)); // exactly +2%
        assertFalse(mk.wouldBeYes(id, 153e8 - 1));
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        _ringAt(id, 153e8, T0 + 2 hours + 1);
        assertTrue(mk.getMarket(id).outcomeYes);
    }

    function test_kind_range() public {
        uint256 id = mk.createMarket(address(feed), ClapperMarkets.Kind.RANGE, 140e8, 160e8, T0 + 1 hours, T0 + 2 hours);
        assertTrue(mk.wouldBeYes(id, 140e8));
        assertTrue(mk.wouldBeYes(id, 160e8 - 1));
        assertFalse(mk.wouldBeYes(id, 160e8));
        assertFalse(mk.wouldBeYes(id, 140e8 - 1));
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        _ringAt(id, 160e8, T0 + 2 hours + 1);
        assertFalse(mk.getMarket(id).outcomeYes);
    }

    function test_kind_aboveBelowStrikeIsNo() public {
        uint256 id = _above(P);
        assertFalse(mk.wouldBeYes(id, P - 1));
    }

    // ---------------------------------------------------------------- voidStale

    function test_voidStale() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        vm.warp(T0 + 8 hours);
        vm.expectRevert(ClapperMarkets.TooEarly.selector);
        mk.voidStale(id);
        vm.warp(T0 + 8 hours + 1);
        mk.voidStale(id);
        assertEq(uint8(mk.getMarket(id).voidReason), uint8(ClapperMarkets.VoidReason.STALE_FEED));
        vm.expectRevert(ClapperMarkets.MarketClosed.selector);
        mk.voidStale(id);
    }

    function test_voidStale_feedNotStale() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        feed.push(P, T0 + 2 hours + 60);
        vm.warp(T0 + 9 hours);
        vm.expectRevert(ClapperMarkets.FeedNotStale.selector);
        mk.voidStale(id);
    }

    // ---------------------------------------------------------------- claim

    function test_claim_proRataAndFee() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 30e6);
        _stake(carol, id, true, 10e6);
        _stake(bob, id, false, 60e6);
        _ringAt(id, P + 1, T0 + 2 hours + 1);
        // pool 100, fee 2, payout 98 to YES (40): alice 73.5, carol 24.5
        assertEq(mk.claimable(id, alice), 73.5e6);
        assertEq(mk.claimable(id, bob), 0);
        uint256 before = usdg.balanceOf(alice);
        vm.expectEmit(true, true, false, true);
        emit ClapperMarkets.Claimed(id, alice, 73.5e6, false);
        vm.prank(alice);
        mk.claim(id);
        assertEq(usdg.balanceOf(alice) - before, 73.5e6);
        vm.prank(carol);
        assertEq(mk.claim(id), 24.5e6);
        assertEq(usdg.balanceOf(address(mk)), 0);
        assertEq(usdg.balanceOf(address(reserve)), 2e6);
    }

    function test_claim_roundingDustGoesToLastClaimer() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 333_333);
        _stake(carol, id, true, 333_333);
        _stake(keeper, id, true, 0.1e6 + 7);
        _stake(bob, id, false, 1_000_001);
        _ringAt(id, P, T0 + 2 hours);
        uint256 payout = mk.getMarket(id).payoutPool;
        vm.prank(alice);
        uint256 a = mk.claim(id);
        vm.prank(keeper);
        uint256 k = mk.claim(id);
        uint256 lastView = mk.claimable(id, carol);
        vm.prank(carol);
        uint256 c = mk.claim(id);
        assertEq(c, lastView);
        assertEq(a + k + c, payout);
        assertEq(usdg.balanceOf(address(mk)), 0);
        assertGe(c, a); // last claimer holds the dust
    }

    function test_claim_errors() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        vm.prank(alice);
        vm.expectRevert(ClapperMarkets.NotFinal.selector);
        mk.claim(id);
        assertEq(mk.claimable(id, alice), 0);
        _ringAt(id, P, T0 + 2 hours);
        vm.prank(bob);
        vm.expectRevert(ClapperMarkets.NothingToClaim.selector); // loser
        mk.claim(id);
        vm.prank(alice);
        mk.claim(id);
        vm.prank(alice);
        vm.expectRevert(ClapperMarkets.AlreadyClaimed.selector); // double claim
        mk.claim(id);
        assertEq(mk.claimable(id, alice), 0);
        vm.prank(carol);
        vm.expectRevert(ClapperMarkets.NothingToClaim.selector); // never staked
        mk.claim(id);
    }

    function test_claim_voidWithNoStakeIsNothing() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        vm.warp(T0 + 1 hours);
        mk.settle(id, 0);
        assertEq(mk.claimable(id, alice), 1e6);
        vm.prank(bob);
        vm.expectRevert(ClapperMarkets.NothingToClaim.selector);
        mk.claim(id);
    }

    function test_claimMany_skipsAndSums() public {
        uint256 a = _above(P);
        uint256 b = _above(P);
        uint256 c = _above(P); // stays open
        _stake(alice, a, true, 5e6);
        _stake(bob, a, false, 5e6);
        _stake(alice, b, true, 2e6); // one-sided -> void refund
        _stake(alice, c, true, 1e6);
        _stake(bob, c, false, 1e6);
        feed.push(P, T0 + 2 hours);
        vm.warp(T0 + 2 hours);
        (uint80 rid,,,,) = feed.latestRoundData();
        mk.settle(a, rid);
        mk.settle(b, 0);
        uint256[] memory ids = new uint256[](3);
        ids[0] = a;
        ids[1] = b;
        ids[2] = c;
        vm.prank(alice);
        uint256 got = mk.claimMany(ids);
        assertEq(got, 9.8e6 + 2e6);
        vm.prank(alice);
        vm.expectRevert(ClapperMarkets.NothingToClaim.selector); // everything already claimed or open
        mk.claimMany(ids);
    }

    function test_claimMany_loserGetsNothing() public {
        uint256 a = _above(P);
        _stake(alice, a, true, 5e6);
        _stake(bob, a, false, 5e6);
        _ringAt(a, P, T0 + 2 hours);
        uint256[] memory ids = new uint256[](1);
        vm.prank(bob);
        vm.expectRevert(ClapperMarkets.NothingToClaim.selector);
        mk.claimMany(ids);
    }

    function test_reentrancy_claimBlocked() public {
        ReentrantUSDG r = new ReentrantUSDG();
        address[] memory fs = new address[](1);
        fs[0] = address(feed);
        ClapperMarkets m2 = new ClapperMarkets(IERC20(address(r)), address(reserve), fs);
        uint256 id = m2.createMarket(address(feed), ClapperMarkets.Kind.ABOVE, P, 0, T0 + 1 hours, T0 + 2 hours);
        r.mint(alice, 10e6);
        r.mint(bob, 10e6);
        vm.prank(alice);
        r.approve(address(m2), type(uint256).max);
        vm.prank(bob);
        r.approve(address(m2), type(uint256).max);
        vm.prank(alice);
        m2.stake(id, true, 10e6);
        vm.prank(bob);
        m2.stake(id, false, 10e6);
        uint80 rid = feed.push(P, T0 + 2 hours);
        vm.warp(T0 + 2 hours);
        m2.settle(id, rid);
        r.arm(address(m2), alice, id);
        vm.prank(alice);
        vm.expectRevert(SafeTransfer.TransferFailed.selector); // inner claim hit Reentrancy, transfer reverted
        m2.claim(id);
        assertEq(r.balanceOf(address(m2)), 19.6e6); // nothing left the contract
    }

    function test_falseReturningTokenReverts() public {
        FalseToken f = new FalseToken();
        address[] memory fs = new address[](1);
        fs[0] = address(feed);
        ClapperMarkets m2 = new ClapperMarkets(IERC20(address(f)), address(reserve), fs);
        uint256 id = m2.createMarket(address(feed), ClapperMarkets.Kind.ABOVE, P, 0, T0 + 1 hours, T0 + 2 hours);
        vm.expectRevert(SafeTransfer.TransferFailed.selector);
        m2.stake(id, true, 1e6);
    }

    // ---------------------------------------------------------------- fuzz: conservation

    function testFuzz_payoutConservation(uint64 y1, uint64 y2, uint64 n1, bool yesWins) public {
        uint256 a1 = bound(y1, 0.1e6, 100_000e6);
        uint256 a2 = bound(y2, 0.1e6, 100_000e6);
        uint256 b1 = bound(n1, 0.1e6, 100_000e6);
        uint256 id = _above(P);
        _stake(alice, id, true, a1);
        _stake(carol, id, true, a2);
        _stake(bob, id, false, b1);
        _ringAt(id, yesWins ? P : P - 1, T0 + 2 hours);
        uint256 total = a1 + a2 + b1;
        uint256 fee = total * 200 / 10_000;
        uint256 paid;
        if (yesWins) {
            vm.prank(alice);
            paid += mk.claim(id);
            vm.prank(carol);
            paid += mk.claim(id);
        } else {
            vm.prank(bob);
            paid += mk.claim(id);
        }
        assertEq(paid + fee, total);
        assertEq(usdg.balanceOf(address(mk)), 0);
    }

    function test_constructor_zeroFeedInList() public {
        address[] memory fs = new address[](2);
        fs[0] = address(feed);
        vm.expectRevert(ClapperMarkets.ZeroAddress.selector);
        new ClapperMarkets(IERC20(address(usdg)), address(reserve), fs);
    }

    function test_claimable_openMarketIsZero() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        assertEq(mk.claimable(id, alice), 0);
    }

    function test_claimable_loserIsZero() public {
        uint256 id = _above(P);
        _stake(alice, id, true, 1e6);
        _stake(bob, id, false, 1e6);
        _ringAt(id, P, T0 + 2 hours);
        assertEq(mk.claimable(id, bob), 0);
        assertEq(mk.claimable(id, alice), 1.96e6);
    }
}
