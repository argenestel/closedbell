// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {CBToken} from "./CBToken.sol";

/// @title ClosedBellDesk
/// @notice The dealer's book on Base. It holds the vault's cash (cbUSD) and stock tokens, and is itself the vault
/// share token (cbLP). The desk agent (the operator) settles each trade in one transaction: it pulls the taker's
/// side under the taker's signed permit and pays out the other side from the vault. The operator decides prices
/// and amounts (the quote, the vault's value per share); the contract makes every settlement atomic, refuses to
/// pay out money held for open orders, and gives the operator no way to move vault funds except through these
/// settlements.
contract ClosedBellDesk is CBToken {
    struct Permit {
        uint256 value;
        uint256 deadline; // 0 means no permit: use an allowance the holder already gave
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    struct Order {
        address owner;
        address tokenIn;
        uint256 amountIn;
        bool open;
    }

    CBToken public immutable usd;
    address public operator;
    mapping(address => bool) public listed;
    address[] public stocks;
    /// Quote, deposit and withdrawal ids already settled, so the operator can't settle the same one twice.
    mapping(bytes32 => bool) public used;
    mapping(bytes32 => Order) public orders;
    /// Tokens held for open orders; not part of the vault's book and never paid out to anyone but the order owner.
    mapping(address => uint256) public escrowed;

    event Fill(
        bytes32 indexed quoteId,
        address indexed taker,
        address indexed stock,
        bool takerBuys,
        uint256 stockAmount,
        uint256 usdAmount
    );
    event Deposit(bytes32 indexed id, address indexed lp, uint256 usdAmount, uint256 shares);
    event Withdraw(
        bytes32 indexed id, address indexed lp, uint256 shares, uint256 usdAmount, address[] tokens, uint256[] amounts
    );
    event IssuerTrade(address indexed stock, bool deskBuys, uint256 stockAmount, uint256 usdAmount);
    event OrderPlaced(bytes32 indexed id, address indexed owner, address tokenIn, uint256 amountIn);
    event OrderSettled(bytes32 indexed id, address tokenOut, uint256 amountOut, uint256 refundIn);
    event OrderRefunded(bytes32 indexed id, uint256 amountIn);
    event Note(string kind, string data);
    event OperatorChanged(address indexed previous, address indexed next);
    event StockListed(address indexed stock, bool listed);

    error NotOperator();
    error NotListed();
    error AlreadyUsed();
    error SelfTrade();
    error VaultShort(address token, uint256 available, uint256 needed);
    error OrderClosed();
    error LengthMismatch();

    constructor(CBToken usd_, address operator_) CBToken("ClosedBell Vault Share", "cbLP", 6) {
        usd = usd_;
        operator = operator_;
        emit OperatorChanged(address(0), operator_);
    }

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    function setOperator(address next) external onlyOwner {
        emit OperatorChanged(operator, next);
        operator = next;
    }

    function listStock(address stock, bool on) external onlyOwner {
        if (on && !listed[stock]) stocks.push(stock);
        listed[stock] = on;
        emit StockListed(stock, on);
    }

    function stockList() external view returns (address[] memory) {
        return stocks;
    }

    /// @notice What the vault can pay out of `token` now: its balance less what open orders hold.
    function available(address token) public view returns (uint256) {
        return CBToken(token).balanceOf(address(this)) - escrowed[token];
    }

    // ---- trades ----

    /// @notice Settle one trade at the desk's quote. Buy: the taker pays `usdAmount` cbUSD and gets `stockAmount`.
    /// Sell: the taker hands over `stockAmount` and gets `usdAmount`.
    function fill(
        bytes32 quoteId,
        address taker,
        address stock,
        bool takerBuys,
        uint256 stockAmount,
        uint256 usdAmount,
        Permit calldata p
    ) external onlyOperator {
        if (!listed[stock]) revert NotListed();
        if (taker == address(this)) revert SelfTrade();
        _use(quoteId);
        if (takerBuys) {
            _pull(usd, taker, usdAmount, p);
            _pay(stock, taker, stockAmount);
        } else {
            _pull(CBToken(stock), taker, stockAmount, p);
            _pay(address(usd), taker, usdAmount);
        }
        emit Fill(quoteId, taker, stock, takerBuys, stockAmount, usdAmount);
    }

    // ---- vault ----

    function deposit(bytes32 id, address lp, uint256 usdAmount, uint256 shares, Permit calldata p)
        external
        onlyOperator
    {
        _use(id);
        _pull(usd, lp, usdAmount, p);
        _mint(lp, shares);
        emit Deposit(id, lp, usdAmount, shares);
    }

    /// @notice Burn `shares` the LP approved to the desk and pay out their slice of cash and each stock.
    function withdraw(
        bytes32 id,
        address lp,
        uint256 shares,
        uint256 usdAmount,
        address[] calldata tokens,
        uint256[] calldata amounts,
        Permit calldata p
    ) external onlyOperator {
        if (tokens.length != amounts.length) revert LengthMismatch();
        _use(id);
        if (p.deadline != 0) {
            try this.permit(lp, address(this), p.value, p.deadline, p.v, p.r, p.s) {} catch {}
        }
        _spendAllowance(lp, address(this), shares);
        _burn(lp, shares);
        if (usdAmount > 0) _pay(address(usd), lp, usdAmount);
        for (uint256 i; i < tokens.length; ++i) {
            if (!listed[tokens[i]]) revert NotListed();
            if (amounts[i] > 0) _pay(tokens[i], lp, amounts[i]);
        }
        emit Withdraw(id, lp, shares, usdAmount, tokens, amounts);
    }

    /// @notice The stock issuer's mint and redeem window: the desk swaps cash for newly made stock tokens, or
    /// hands stock back for cash. On testnet the desk plays the issuer, so this burns one side and mints the other.
    function issuerTrade(address stock, bool deskBuys, uint256 stockAmount, uint256 usdAmount) external onlyOperator {
        if (!listed[stock]) revert NotListed();
        if (deskBuys) {
            _need(address(usd), usdAmount);
            usd.burn(usdAmount);
            CBToken(stock).mint(address(this), stockAmount);
        } else {
            _need(stock, stockAmount);
            CBToken(stock).burn(stockAmount);
            usd.mint(address(this), usdAmount);
        }
        emit IssuerTrade(stock, deskBuys, stockAmount, usdAmount);
    }

    // ---- orders that fill at the open ----

    function placeOrder(bytes32 id, address owner_, address tokenIn, uint256 amountIn, Permit calldata p)
        external
        onlyOperator
    {
        if (tokenIn != address(usd) && !listed[tokenIn]) revert NotListed();
        if (orders[id].owner != address(0)) revert AlreadyUsed();
        _pull(CBToken(tokenIn), owner_, amountIn, p);
        orders[id] = Order(owner_, tokenIn, amountIn, true);
        escrowed[tokenIn] += amountIn;
        emit OrderPlaced(id, owner_, tokenIn, amountIn);
    }

    /// @notice Fill an open order at the opening price: the money it held joins the vault's book, the owner gets
    /// `amountOut` of `tokenOut`, and any part of the order that didn't fill (`refundIn`) goes back to them.
    function settleOrder(bytes32 id, address tokenOut, uint256 amountOut, uint256 refundIn) external onlyOperator {
        Order storage o = orders[id];
        if (!o.open) revert OrderClosed();
        if (tokenOut != address(usd) && !listed[tokenOut]) revert NotListed();
        o.open = false;
        escrowed[o.tokenIn] -= o.amountIn;
        if (refundIn > o.amountIn) refundIn = o.amountIn;
        if (amountOut > 0) _pay(tokenOut, o.owner, amountOut);
        if (refundIn > 0) CBToken(o.tokenIn).transfer(o.owner, refundIn);
        emit OrderSettled(id, tokenOut, amountOut, refundIn);
    }

    function refundOrder(bytes32 id) external onlyOperator {
        Order storage o = orders[id];
        if (!o.open) revert OrderClosed();
        o.open = false;
        escrowed[o.tokenIn] -= o.amountIn;
        CBToken(o.tokenIn).transfer(o.owner, o.amountIn);
        emit OrderRefunded(id, o.amountIn);
    }

    // ---- the desk's public record ----

    /// @notice An entry in the desk's public record: decisions, the hourly revenue and cost ledger, its profile.
    function note(string calldata kind, string calldata data) external onlyOperator {
        emit Note(kind, data);
    }

    // ---- internals ----

    function _use(bytes32 id) private {
        if (used[id]) revert AlreadyUsed();
        used[id] = true;
    }

    function _pull(CBToken token, address from, uint256 amount, Permit calldata p) private {
        if (p.deadline != 0) {
            // A permit someone already submitted would make this revert; the allowance is in place either way.
            try token.permit(from, address(this), p.value, p.deadline, p.v, p.r, p.s) {} catch {}
        }
        token.transferFrom(from, address(this), amount);
    }

    function _need(address token, uint256 amount) private view {
        uint256 have = available(token);
        if (have < amount) revert VaultShort(token, have, amount);
    }

    function _pay(address token, address to, uint256 amount) private {
        _need(token, amount);
        CBToken(token).transfer(to, amount);
    }
}
