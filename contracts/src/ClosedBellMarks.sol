// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title ClosedBell marks for tokenized US stocks on Hedera
/// @notice The desk posts, for each stock, a price, an uncertainty band and whether the exchange is open.
/// While the exchange is closed the price is the last print and the band says how far the stock could
/// have moved since (one standard deviation, plus any event risk the desk's analyst flagged). Lenders and
/// perps can value stock tokens over a weekend with `lowerBound` / `upperBound` instead of trusting a
/// stale print.
/// @dev One signer: the desk, which also trades on these prices. Read it as the desk's signed mark, not
/// a neutral oracle; use the band and the age checks, and cap what you let depend on it.
contract ClosedBellMarks {
    uint8 public constant decimals = 8;

    enum Status {
        None, // never posted
        Open, // the exchange is open: the price is live
        Closed, // the exchange is closed: last print, band covers the drift since
        Paused // the desk would not trade this stock right now (event, split, bad data): do not use
    }

    /// One storage slot per stock.
    struct Mark {
        int64 price; // USD per token, 8 decimals
        uint32 bandBps; // one standard deviation of where the price could really be, in basis points
        Status status;
        uint40 priceTime; // when the underlying last printed (unix seconds)
        uint40 postedAt; // when the desk posted this mark (set by the contract)
        uint40 nextOpen; // next regular-session open (unix seconds), 0 while open
    }

    address public desk;
    mapping(bytes32 => Mark) private marks;
    bytes32[] private listed;

    event MarkPosted(bytes32 indexed symbol, int64 price, uint32 bandBps, Status status, uint40 priceTime, uint40 nextOpen);
    event DeskChanged(address indexed previous, address indexed next);

    error NotDesk();
    error LengthMismatch();
    error BadMark(bytes32 symbol);
    error NoMark(bytes32 symbol);
    error Stale(bytes32 symbol, uint256 age);
    error NotUsable(bytes32 symbol, Status status);

    constructor() {
        desk = msg.sender;
        emit DeskChanged(address(0), msg.sender);
    }

    modifier onlyDesk() {
        if (msg.sender != desk) revert NotDesk();
        _;
    }

    /// @notice Post marks for several stocks in one transaction. `postedAt` is ignored and set to now.
    function post(bytes32[] calldata ids, Mark[] calldata next) external onlyDesk {
        if (ids.length != next.length) revert LengthMismatch();
        for (uint256 i; i < ids.length; ++i) {
            Mark calldata m = next[i];
            bytes32 s = ids[i];
            if (s == bytes32(0) || m.price <= 0 || m.status == Status.None || m.priceTime > block.timestamp + 300) {
                revert BadMark(s);
            }
            if (marks[s].status == Status.None) listed.push(s);
            marks[s] = Mark(m.price, m.bandBps, m.status, m.priceTime, uint40(block.timestamp), m.nextOpen);
            emit MarkPosted(s, m.price, m.bandBps, m.status, m.priceTime, m.nextOpen);
        }
    }

    function setDesk(address next) external onlyDesk {
        emit DeskChanged(desk, next);
        desk = next;
    }

    /// @notice The raw mark, whatever its age or status. Status None means never posted.
    function latest(bytes32 symbol) public view returns (Mark memory) {
        return marks[symbol];
    }

    /// @notice Same as `latest`, keyed by the plain ticker, e.g. "NVDA".
    function latestOf(string calldata symbol) external view returns (Mark memory) {
        return marks[bytes32(bytes(symbol))];
    }

    /// @notice Several marks in one call, in the order asked.
    function latestMany(bytes32[] calldata ids) external view returns (Mark[] memory out) {
        out = new Mark[](ids.length);
        for (uint256 i; i < ids.length; ++i) out[i] = marks[ids[i]];
    }

    /// @notice Every stock the desk has posted, in the order first posted.
    function symbols() external view returns (bytes32[] memory) {
        return listed;
    }

    /// @notice The price and band, only if posted within `maxAge` seconds and not paused. Reverts otherwise.
    function priceNoOlderThan(bytes32 symbol, uint256 maxAge) public view returns (int64 price, uint32 bandBps, Status status) {
        Mark memory m = marks[symbol];
        if (m.status == Status.None) revert NoMark(symbol);
        if (m.status == Status.Paused) revert NotUsable(symbol, m.status);
        uint256 age = block.timestamp - m.postedAt;
        if (age > maxAge) revert Stale(symbol, age);
        return (m.price, m.bandBps, m.status);
    }

    /// @notice A conservative value for collateral: price minus `bands` standard deviations (floored at 0).
    /// `bands` is in hundredths, so 200 means two standard deviations.
    function lowerBound(bytes32 symbol, uint256 maxAge, uint256 bands) external view returns (int64) {
        (int64 price, uint32 bandBps,) = priceNoOlderThan(symbol, maxAge);
        uint256 cut = uint256(uint64(price)) * bandBps * bands / 1_000_000;
        return cut >= uint256(uint64(price)) ? int64(0) : price - int64(uint64(cut));
    }

    /// @notice A conservative value for debt: price plus `bands` standard deviations.
    function upperBound(bytes32 symbol, uint256 maxAge, uint256 bands) external view returns (int64) {
        (int64 price, uint32 bandBps,) = priceNoOlderThan(symbol, maxAge);
        uint256 add = uint256(uint64(price)) * bandBps * bands / 1_000_000;
        return price + int64(uint64(add));
    }
}
