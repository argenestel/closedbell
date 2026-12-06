// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ClosedBellMarks} from "../src/ClosedBellMarks.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function expectRevert(bytes calldata) external;
}

contract ClosedBellMarksTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    ClosedBellMarks marks;
    bytes32 constant NVDA = bytes32("NVDA");

    function setUp() public {
        vm.warp(1_765_000_000);
        marks = new ClosedBellMarks();
    }

    function one(int64 price, uint32 band, ClosedBellMarks.Status status) internal view returns (bytes32[] memory s, ClosedBellMarks.Mark[] memory m) {
        s = new bytes32[](1);
        m = new ClosedBellMarks.Mark[](1);
        s[0] = NVDA;
        m[0] = ClosedBellMarks.Mark(price, band, status, uint40(block.timestamp - 3600), 0, uint40(block.timestamp + 86400));
    }

    function test_postAndRead() public {
        (bytes32[] memory s, ClosedBellMarks.Mark[] memory m) = one(180_00000000, 250, ClosedBellMarks.Status.Closed);
        marks.post(s, m);
        ClosedBellMarks.Mark memory got = marks.latestOf("NVDA");
        require(got.price == 180_00000000 && got.bandBps == 250 && got.postedAt == block.timestamp, "stored");
        require(marks.symbols().length == 1, "listed once");
        marks.post(s, m);
        require(marks.symbols().length == 1, "still listed once");
    }

    function test_bounds() public {
        (bytes32[] memory s, ClosedBellMarks.Mark[] memory m) = one(100_00000000, 250, ClosedBellMarks.Status.Closed);
        marks.post(s, m);
        // two standard deviations of 2.5% = 5%
        require(marks.lowerBound(NVDA, 3600, 200) == 95_00000000, "lower");
        require(marks.upperBound(NVDA, 3600, 200) == 105_00000000, "upper");
    }

    function test_onlyDeskPosts() public {
        (bytes32[] memory s, ClosedBellMarks.Mark[] memory m) = one(100_00000000, 250, ClosedBellMarks.Status.Open);
        vm.prank(address(0xBEEF));
        vm.expectRevert(abi.encodeWithSelector(ClosedBellMarks.NotDesk.selector));
        marks.post(s, m);
    }

    function test_staleReverts() public {
        (bytes32[] memory s, ClosedBellMarks.Mark[] memory m) = one(100_00000000, 250, ClosedBellMarks.Status.Open);
        marks.post(s, m);
        vm.warp(block.timestamp + 7200);
        vm.expectRevert(abi.encodeWithSelector(ClosedBellMarks.Stale.selector, NVDA, uint256(7200)));
        marks.priceNoOlderThan(NVDA, 3600);
    }

    function test_pausedReverts() public {
        (bytes32[] memory s, ClosedBellMarks.Mark[] memory m) = one(100_00000000, 250, ClosedBellMarks.Status.Paused);
        marks.post(s, m);
        vm.expectRevert(abi.encodeWithSelector(ClosedBellMarks.NotUsable.selector, NVDA, ClosedBellMarks.Status.Paused));
        marks.lowerBound(NVDA, 3600, 200);
    }

    function test_rejectsBadPrice() public {
        (bytes32[] memory s, ClosedBellMarks.Mark[] memory m) = one(0, 250, ClosedBellMarks.Status.Open);
        vm.expectRevert(abi.encodeWithSelector(ClosedBellMarks.BadMark.selector, NVDA));
        marks.post(s, m);
    }
}
