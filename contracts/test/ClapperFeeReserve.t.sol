// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ClapperFeeReserve} from "../src/ClapperFeeReserve.sol";
import {IERC20, ISwapRouter02, SafeTransfer} from "../src/Interfaces.sol";
import {MockUSDG, MockRouter, FalseToken} from "./Mocks.sol";

contract ClapperFeeReserveTest is Test {
    MockUSDG usdg;
    MockUSDG clapper;
    MockRouter router;
    ClapperFeeReserve reserve;
    address weth = makeAddr("weth");
    address stranger = makeAddr("stranger");

    function setUp() public {
        vm.warp(1_800_000_000);
        usdg = new MockUSDG();
        clapper = new MockUSDG();
        router = new MockRouter();
        reserve = new ClapperFeeReserve(IERC20(address(usdg)), ISwapRouter02(address(router)));
        usdg.mint(address(reserve), 1_200e6);
    }

    function _path() internal view returns (bytes memory) {
        return abi.encodePacked(address(usdg), uint24(3000), weth, uint24(10000), address(clapper));
    }

    function test_constructorRejectsZero() public {
        vm.expectRevert(ClapperFeeReserve.ZeroAddress.selector);
        new ClapperFeeReserve(IERC20(address(0)), ISwapRouter02(address(router)));
        vm.expectRevert(ClapperFeeReserve.ZeroAddress.selector);
        new ClapperFeeReserve(IERC20(address(usdg)), ISwapRouter02(address(0)));
    }

    function test_buyAndBurnRevertsUntilTokenSet() public {
        assertFalse(reserve.isLive());
        assertEq(reserve.balance(), 1_200e6);
        vm.expectRevert(ClapperFeeReserve.BuyAndBurnNotLive.selector);
        reserve.buyAndBurn(1e6, 0);
    }

    function test_setToken_onlyDeployerOnce() public {
        vm.prank(stranger);
        vm.expectRevert(ClapperFeeReserve.OnlyDeployer.selector);
        reserve.setToken(address(clapper), _path());
        vm.expectRevert(ClapperFeeReserve.ZeroAddress.selector);
        reserve.setToken(address(0), _path());
        vm.expectEmit(true, false, false, true);
        emit ClapperFeeReserve.TokenSet(address(clapper), _path());
        reserve.setToken(address(clapper), _path());
        assertTrue(reserve.isLive());
        assertEq(reserve.token(), address(clapper));
        assertEq(reserve.path(), _path());
        vm.expectRevert(ClapperFeeReserve.TokenAlreadySet.selector);
        reserve.setToken(address(clapper), _path());
    }

    function test_setToken_pathChecks() public {
        vm.expectRevert(ClapperFeeReserve.BadPath.selector); // too short
        reserve.setToken(address(clapper), abi.encodePacked(address(usdg)));
        vm.expectRevert(ClapperFeeReserve.BadPath.selector); // wrong length shape
        reserve.setToken(address(clapper), abi.encodePacked(address(usdg), uint24(3000), address(clapper), uint8(1)));
        vm.expectRevert(ClapperFeeReserve.BadPath.selector); // does not start at USDG
        reserve.setToken(address(clapper), abi.encodePacked(weth, uint24(3000), address(clapper)));
        vm.expectRevert(ClapperFeeReserve.BadPath.selector); // does not end at the token
        reserve.setToken(address(clapper), abi.encodePacked(address(usdg), uint24(3000), weth));
        reserve.setToken(address(clapper), abi.encodePacked(address(usdg), uint24(3000), address(clapper))); // single hop ok
    }

    function test_buyAndBurn_capsCooldownAndBurns() public {
        reserve.setToken(address(clapper), _path());
        vm.prank(stranger);
        uint256 out = reserve.buyAndBurn(10_000e6, 0); // capped at 500
        assertEq(out, 500e6 * 1000);
        assertEq(clapper.balanceOf(reserve.DEAD()), 500e6 * 1000);
        assertEq(usdg.balanceOf(address(reserve)), 700e6);
        assertEq(usdg.allowance(address(reserve), address(router)), 0);
        assertEq(reserve.totalUsdgBurned(), 500e6);
        assertEq(reserve.totalTokenBurned(), 500e6 * 1000);

        vm.expectRevert(ClapperFeeReserve.Cooldown.selector);
        reserve.buyAndBurn(1e6, 0);
        vm.warp(block.timestamp + 1 hours);
        reserve.buyAndBurn(100e6, 0); // below cap
        assertEq(usdg.balanceOf(address(reserve)), 600e6);
        vm.warp(block.timestamp + 1 hours);
        reserve.buyAndBurn(500e6, 0);
        vm.warp(block.timestamp + 1 hours);
        vm.expectEmit(true, false, false, true);
        emit ClapperFeeReserve.BoughtAndBurned(address(this), 100e6, 100e6 * 1000);
        reserve.buyAndBurn(type(uint256).max, 0); // capped at balance
        vm.warp(block.timestamp + 1 hours);
        vm.expectRevert(ClapperFeeReserve.NothingToBurn.selector);
        reserve.buyAndBurn(1e6, 0);
    }

    function test_buyAndBurn_minOutEnforced() public {
        reserve.setToken(address(clapper), _path());
        vm.expectRevert(bytes("Too little received"));
        reserve.buyAndBurn(1e6, 1e6 * 1000 + 1);
    }

    function test_buyAndBurn_reentrancyBlocked() public {
        reserve.setToken(address(clapper), _path());
        router.setReenter(true);
        vm.expectRevert(ClapperFeeReserve.Reentrancy.selector);
        reserve.buyAndBurn(1e6, 0);
    }

    function test_buyAndBurn_failedApproveReverts() public {
        FalseToken f = new FalseToken();
        ClapperFeeReserve r2 = new ClapperFeeReserve(IERC20(address(f)), ISwapRouter02(address(router)));
        r2.setToken(address(clapper), abi.encodePacked(address(f), uint24(3000), address(clapper)));
        vm.expectRevert(SafeTransfer.TransferFailed.selector);
        r2.buyAndBurn(1e6, 0);
    }
}
