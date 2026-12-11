"""
Validates an engine step's `challenge.check` JavaScript condition on the server so only safe pure
comparisons/arithmetic over `state.<known_key>` and `Math.*` reach the browser (where engine-host.js
evaluates the exact same grammar without `eval` or `new Function`).
"""
from __future__ import annotations

import re

SAFE_MATH_FUNCTIONS = {
    "abs", "round", "floor", "ceil", "min", "max", "sqrt", "pow",
    "log", "log2", "log10", "exp", "sin", "cos", "tan", "sign", "trunc", "hypot",
}
SAFE_MATH_CONSTANTS = {"PI", "E"}
FORBIDDEN_KEYS = {"__proto__", "constructor", "prototype"}

TOKEN_SPECIFICATION = re.compile(
    r"""
    \s*(?:
        (?P<NUMBER>(?:\d+\.?\d*|\.\d+)(?:[eE][+\-]?\d+)?)
      | (?P<STRING>'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")
      | (?P<OPERATOR>===|!==|==|!=|<=|>=|&&|\|\||\*\*|[+\-*/%<>!?:.,()\[\]])
      | (?P<IDENTIFIER>[A-Za-z_$][A-Za-z0-9_$]*)
    )
    """,
    re.VERBOSE,
)


def _unquote_string(literal: str) -> str:
    body = literal[1:-1]
    return re.sub(r"\\(.)", r"\1", body)


def _tokenize(expression: str) -> list[tuple[str, str]] | None:
    tokens: list[tuple[str, str]] = []
    position = 0
    while position < len(expression):
        if expression[position:].isspace():
            break
        match = TOKEN_SPECIFICATION.match(expression, position)
        if not match or match.end() == position:
            return None
        kind = match.lastgroup
        if not kind:
            return None
        tokens.append((kind, match.group(kind)))
        position = match.end()
    return tokens


class _ChallengeParser:
    def __init__(self, tokens: list[tuple[str, str]], known_keys: set[str]):
        self.tokens = tokens
        self.known_keys = known_keys - FORBIDDEN_KEYS
        self.cursor = 0
        self.referenced_keys: set[str] = set()

    def peek(self) -> tuple[str, str] | None:
        return self.tokens[self.cursor] if self.cursor < len(self.tokens) else None

    def consume(self, expected_kind: str | None = None, expected_value: str | None = None) -> tuple[str, str]:
        current = self.peek()
        if current is None:
            raise ValueError("unexpected end of expression")
        if expected_kind is not None and current[0] != expected_kind:
            raise ValueError(f"expected {expected_kind}")
        if expected_value is not None and current[1] != expected_value:
            raise ValueError(f"expected {expected_value}")
        self.cursor += 1
        return current

    def parse(self) -> bool:
        if not self.tokens:
            return False
        self._parse_ternary()
        if self.cursor != len(self.tokens):
            return False
        return bool(self.referenced_keys) and self.referenced_keys.issubset(self.known_keys)

    def _parse_ternary(self) -> None:
        self._parse_logical_or()
        if self.peek() == ("OPERATOR", "?"):
            self.consume("OPERATOR", "?")
            self._parse_ternary()
            self.consume("OPERATOR", ":")
            self._parse_ternary()

    def _parse_logical_or(self) -> None:
        self._parse_logical_and()
        while self.peek() == ("OPERATOR", "||"):
            self.consume()
            self._parse_logical_and()

    def _parse_logical_and(self) -> None:
        self._parse_equality()
        while self.peek() == ("OPERATOR", "&&"):
            self.consume()
            self._parse_equality()

    def _parse_equality(self) -> None:
        self._parse_relational()
        while self.peek() in (
            ("OPERATOR", "==="),
            ("OPERATOR", "!=="),
            ("OPERATOR", "=="),
            ("OPERATOR", "!="),
        ):
            self.consume()
            self._parse_relational()

    def _parse_relational(self) -> None:
        self._parse_additive()
        while self.peek() in (
            ("OPERATOR", "<"),
            ("OPERATOR", "<="),
            ("OPERATOR", ">"),
            ("OPERATOR", ">="),
        ):
            self.consume()
            self._parse_additive()

    def _parse_additive(self) -> None:
        self._parse_multiplicative()
        while self.peek() in (("OPERATOR", "+"), ("OPERATOR", "-")):
            self.consume()
            self._parse_multiplicative()

    def _parse_multiplicative(self) -> None:
        self._parse_exponentiation()
        while self.peek() in (("OPERATOR", "*"), ("OPERATOR", "/"), ("OPERATOR", "%")):
            self.consume()
            self._parse_exponentiation()

    def _parse_exponentiation(self) -> None:
        self._parse_unary()
        if self.peek() == ("OPERATOR", "**"):
            self.consume()
            self._parse_exponentiation()

    def _parse_unary(self) -> None:
        if self.peek() in (("OPERATOR", "!"), ("OPERATOR", "-"), ("OPERATOR", "+")):
            self.consume()
            self._parse_unary()
            return
        self._parse_primary()

    def _parse_primary(self) -> None:
        token = self.peek()
        if token is None:
            raise ValueError("missing value")
        kind, value = token
        if kind in ("NUMBER", "STRING"):
            self.consume()
            return
        if token == ("OPERATOR", "("):
            self.consume("OPERATOR", "(")
            self._parse_ternary()
            self.consume("OPERATOR", ")")
            return
        if kind == "IDENTIFIER":
            if value in ("true", "false", "null", "undefined"):
                self.consume()
                return
            if value == "state":
                self._parse_state_lookup()
                return
            if value == "Math":
                self._parse_math_member()
                return
            if value == "Number":
                self._parse_number_helper()
                return
        raise ValueError(f"disallowed token {value!r}")

    def _parse_state_lookup(self) -> None:
        self.consume("IDENTIFIER", "state")
        next_token = self.peek()
        if next_token == ("OPERATOR", "."):
            self.consume("OPERATOR", ".")
            _, property_name = self.consume("IDENTIFIER")
        elif next_token == ("OPERATOR", "["):
            self.consume("OPERATOR", "[")
            _, raw_literal = self.consume("STRING")
            self.consume("OPERATOR", "]")
            property_name = _unquote_string(raw_literal)
        else:
            raise ValueError("bare state object is not allowed")
        if property_name in FORBIDDEN_KEYS or property_name not in self.known_keys:
            raise ValueError(f"unknown state property {property_name!r}")
        self.referenced_keys.add(property_name)

    def _parse_math_member(self) -> None:
        self.consume("IDENTIFIER", "Math")
        self.consume("OPERATOR", ".")
        _, member_name = self.consume("IDENTIFIER")
        if member_name in SAFE_MATH_CONSTANTS:
            return
        if member_name not in SAFE_MATH_FUNCTIONS:
            raise ValueError(f"disallowed Math member {member_name!r}")
        self._parse_call_arguments(min_arguments=1, max_arguments=8)

    def _parse_number_helper(self) -> None:
        self.consume("IDENTIFIER", "Number")
        self.consume("OPERATOR", ".")
        _, member_name = self.consume("IDENTIFIER")
        if member_name != "isFinite":
            raise ValueError(f"disallowed Number member {member_name!r}")
        self._parse_call_arguments(min_arguments=1, max_arguments=1)

    def _parse_call_arguments(self, min_arguments: int, max_arguments: int) -> None:
        self.consume("OPERATOR", "(")
        argument_count = 0
        if self.peek() != ("OPERATOR", ")"):
            while True:
                self._parse_ternary()
                argument_count += 1
                if argument_count > max_arguments:
                    raise ValueError("too many arguments")
                if self.peek() != ("OPERATOR", ","):
                    break
                self.consume("OPERATOR", ",")
        self.consume("OPERATOR", ")")
        if argument_count < min_arguments:
            raise ValueError("too few arguments")


def validate_challenge_expression(expression: str, known_keys: set[str]) -> bool:
    """True when `expression` is a pure safe condition referencing only `known_keys` on `state`."""
    raw_text = str(expression or "").strip()
    if not raw_text or len(raw_text) > 300:
        return False
    tokens = _tokenize(raw_text)
    if not tokens:
        return False
    try:
        return _ChallengeParser(tokens, known_keys).parse()
    except ValueError:
        return False
