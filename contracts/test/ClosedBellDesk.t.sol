// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CBToken} from "../src/CBToken.sol";
import {ClosedBellDesk} from "../src/ClosedBellDesk.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function expectRevert(bytes calldata) external;
    function expectRevert() external;
    function addr(uint256) external returns (address);
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
}

contract ClosedBellDeskTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    CBToken usd;
    CBToken nvda;
    ClosedBellDesk desk;
    address op = address(0xD35C);
    uint256 takerKey = 0xA11CE;
    address taker;

    function setUp() public {
        vm.warp(1_765_000_000);
        taker = vm.addr(takerKey);
        usd = new CBToken("ClosedBell Dollar", "cbUSD", 6);
        nvda = new CBToken("NVIDIA test stock", "mNVDA", 8);
        desk = new ClosedBellDesk(usd, op);
        desk.listStock(address(nvda), true);
        usd.setMinter(address(this), true);
        nvda.setMinter(address(this), true);
        usd.setMinter(address(desk), true);
        nvda.setMinter(address(desk), true);
        usd.mint(address(desk), 10_000e6);
        nvda.mint(address(desk), 50e8);
        usd.mint(taker, 1_000e6);
    }

    function _permit(CBToken token, uint256 value) internal returns (ClosedBellDesk.Permit memory p) {
        uint256 deadline = block.timestamp + 300;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                token.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(token.PERMIT_TYPEHASH(), taker, address(desk), value, token.nonces(taker), deadline))
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(takerKey, digest);
        p = ClosedBellDesk.Permit(value, deadline, v, r, s);
    }

    function _none() internal pure returns (ClosedBellDesk.Permit memory p) {}

    function _eq(uint256 a, uint256 b) internal pure {
        require(a == b, "not equal");
    }

    function testBuyWithPermit() public {
        ClosedBellDesk.Permit memory p = _permit(usd, 180e6);
        vm.prank(op);
        desk.fill(bytes32("q1"), taker, address(nvda), true, 1e8, 180e6, p);
        _eq(nvda.balanceOf(taker), 1e8);
        _eq(usd.balanceOf(taker), 820e6);
        _eq(usd.balanceOf(address(desk)), 10_180e6);
    }

    function testSellWithPermit() public {
        nvda.mint(taker, 2e8);
        ClosedBellDesk.Permit memory p = _permit(nvda, 2e8);
        vm.prank(op);
        desk.fill(bytes32("q2"), taker, address(nvda), false, 2e8, 350e6, p);
        _eq(nvda.balanceOf(taker), 0);
        _eq(usd.balanceOf(taker), 1_350e6);
    }

    function testQuoteCannotSettleTwice() public {
        ClosedBellDesk.Permit memory p = _permit(usd, type(uint256).max);
        vm.prank(op);
        desk.fill(bytes32("q3"), taker, address(nvda), true, 1e8, 180e6, p);
        vm.prank(op);
        vm.expectRevert(abi.encodeWithSelector(ClosedBellDesk.AlreadyUsed.selector));
        desk.fill(bytes32("q3"), taker, address(nvda), true, 1e8, 180e6, _none());
    }

    function testOnlyOperatorSettles() public {
        ClosedBellDesk.Permit memory p = _permit(usd, 180e6);
        vm.expectRevert(abi.encodeWithSelector(ClosedBellDesk.NotOperator.selector));
        desk.fill(bytes32("q4"), taker, address(nvda), true, 1e8, 180e6, p);
    }

    function testNoPullWithoutApproval() public {
        vm.prank(op);
        vm.expectRevert();
        desk.fill(bytes32("q5"), taker, address(nvda), true, 1e8, 180e6, _none());
    }

    function testDepositAndWithdraw() public {
        ClosedBellDesk.Permit memory p = _permit(usd, 500e6);
        vm.prank(op);
        desk.deposit(bytes32("d1"), taker, 500e6, 480e6, p);
        _eq(desk.balanceOf(taker), 480e6);
        _eq(usd.balanceOf(taker), 500e6);

        ClosedBellDesk.Permit memory q = _permit(CBToken(address(desk)), 480e6);
        address[] memory tokens = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        tokens[0] = address(nvda);
        amounts[0] = 1e8;
        vm.prank(op);
        desk.withdraw(bytes32("w1"), taker, 480e6, 300e6, tokens, amounts, q);
        _eq(desk.balanceOf(taker), 0);
        _eq(desk.totalSupply(), 0);
        _eq(usd.balanceOf(taker), 800e6);
        _eq(nvda.balanceOf(taker), 1e8);
    }

    function testWithdrawNeedsTheLpsApproval() public {
        ClosedBellDesk.Permit memory p = _permit(usd, 500e6);
        vm.prank(op);
        desk.deposit(bytes32("d2"), taker, 500e6, 500e6, p);
        address[] memory none = new address[](0);
        vm.prank(op);
        vm.expectRevert();
        desk.withdraw(bytes32("w2"), taker, 500e6, 500e6, none, new uint256[](0), _none());
    }

    function testIssuerWindow() public {
        vm.prank(op);
        desk.issuerTrade(address(nvda), true, 2e8, 360e6);
        _eq(nvda.balanceOf(address(desk)), 52e8);
        _eq(usd.balanceOf(address(desk)), 9_640e6);
        vm.prank(op);
        desk.issuerTrade(address(nvda), false, 1e8, 179e6);
        _eq(nvda.balanceOf(address(desk)), 51e8);
        _eq(usd.balanceOf(address(desk)), 9_819e6);
    }

    function testOrderEscrowIsNotThePayoutPool() public {
        ClosedBellDesk.Permit memory p = _permit(usd, 1_000e6);
        vm.prank(op);
        desk.placeOrder(bytes32("o1"), taker, address(usd), 1_000e6, p);
        _eq(desk.escrowed(address(usd)), 1_000e6);
        _eq(desk.available(address(usd)), 10_000e6);
        // The vault's own cash can't be paid out past what it holds outside escrow.
        vm.prank(op);
        vm.expectRevert(
            abi.encodeWithSelector(ClosedBellDesk.VaultShort.selector, address(usd), 10_000e6, 10_500e6)
        );
        desk.issuerTrade(address(nvda), true, 1e8, 10_500e6);
        // Fill at the open: 900 of the 1,000 buys 5 shares, 100 goes back.
        vm.prank(op);
        desk.settleOrder(bytes32("o1"), address(nvda), 5e8, 100e6);
        _eq(nvda.balanceOf(taker), 5e8);
        _eq(usd.balanceOf(taker), 100e6);
        _eq(desk.escrowed(address(usd)), 0);
        vm.prank(op);
        vm.expectRevert(abi.encodeWithSelector(ClosedBellDesk.OrderClosed.selector));
        desk.refundOrder(bytes32("o1"));
    }

    function testRefundOrder() public {
        ClosedBellDesk.Permit memory p = _permit(usd, 400e6);
        vm.prank(op);
        desk.placeOrder(bytes32("o2"), taker, address(usd), 400e6, p);
        _eq(usd.balanceOf(taker), 600e6);
        vm.prank(op);
        desk.refundOrder(bytes32("o2"));
        _eq(usd.balanceOf(taker), 1_000e6);
        _eq(desk.escrowed(address(usd)), 0);
    }

    function testUnlistedStockRefused() public {
        CBToken other = new CBToken("Other", "X", 8);
        vm.prank(op);
        vm.expectRevert(abi.encodeWithSelector(ClosedBellDesk.NotListed.selector));
        desk.fill(bytes32("q6"), taker, address(other), true, 1, 1, _none());
    }
}
