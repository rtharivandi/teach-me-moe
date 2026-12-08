"""
A safe calculator for Net-san (the `calculate` tool), so numbers in lessons, quizzes, notes and
grading are computed instead of guessed.

It only evaluates maths: numbers, + - * / // % **, comparisons, lists, list comprehensions over
range(), variables assigned in earlier lines, and the whitelisted functions below. There are no
imports, attributes, files or network, and sizes/exponents are capped, so text that sneaks into a
lesson (e.g. from uploaded slides) cannot make it do anything but arithmetic.

    calculate(["fixed = 3000", "profit_a = 10*900 - 4*900 - fixed", "profit_b = (10 - 6) * 900"])
    -> ["fixed = 3000", "profit_a = 2400", "profit_b = 3600"]
"""
from __future__ import annotations

import ast
import math
import operator
import statistics

MAX_LINES = 40
MAX_LINE_LENGTH = 400
MAX_SEQUENCE_LENGTH = 10000
MAX_EXPONENT = 1000
MAX_INTEGER_BITS = 4096
MAX_FACTORIAL = 1000


class CalculatorError(ValueError):
    pass


# ---------------------------------------------------------------- functions Net-san may call
def _normal_pdf(x, mean=0.0, sd=1.0):
    if sd <= 0:
        raise CalculatorError("sd must be positive")
    return math.exp(-0.5 * ((x - mean) / sd) ** 2) / (sd * math.sqrt(2 * math.pi))


def _normal_cdf(x, mean=0.0, sd=1.0):
    if sd <= 0:
        raise CalculatorError("sd must be positive")
    return 0.5 * (1 + math.erf((x - mean) / (sd * math.sqrt(2))))


def _binomial_pmf(k, n, p):
    return math.comb(int(n), int(k)) * p ** k * (1 - p) ** (n - k)


def _binomial_cdf(k, n, p):
    return sum(_binomial_pmf(index, n, p) for index in range(0, int(k) + 1))


def _factorial(number):
    if number > MAX_FACTORIAL:
        raise CalculatorError(f"factorial is limited to {MAX_FACTORIAL}")
    return math.factorial(int(number))


def _limited_range(*arguments):
    numbers = range(*[int(value) for value in arguments])
    if len(numbers) > MAX_SEQUENCE_LENGTH:
        raise CalculatorError(f"range is limited to {MAX_SEQUENCE_LENGTH} items")
    return numbers


FUNCTIONS = {
    # basics
    "abs": abs, "round": round, "min": min, "max": max, "sum": sum, "len": len,
    "int": int, "float": float, "range": _limited_range, "sorted": sorted,
    # math
    "sqrt": math.sqrt, "cbrt": lambda value: math.copysign(abs(value) ** (1 / 3), value),
    "exp": math.exp, "log": math.log, "ln": math.log, "log10": math.log10, "log2": math.log2,
    "sin": math.sin, "cos": math.cos, "tan": math.tan, "asin": math.asin, "acos": math.acos,
    "atan": math.atan, "atan2": math.atan2, "sinh": math.sinh, "cosh": math.cosh, "tanh": math.tanh,
    "degrees": math.degrees, "radians": math.radians, "hypot": math.hypot,
    "floor": math.floor, "ceil": math.ceil, "gcd": math.gcd, "lcm": math.lcm,
    "factorial": _factorial, "comb": math.comb, "perm": math.perm,
    "erf": math.erf, "erfc": math.erfc, "gamma": math.gamma,
    # statistics
    "mean": statistics.mean, "median": statistics.median, "mode": statistics.mode,
    "stdev": statistics.stdev, "pstdev": statistics.pstdev,
    "variance": statistics.variance, "pvariance": statistics.pvariance,
    "normal_pdf": _normal_pdf, "normal_cdf": _normal_cdf,
    "binomial_pmf": _binomial_pmf, "binomial_cdf": _binomial_cdf,
}
CONSTANTS = {"pi": math.pi, "e": math.e, "tau": math.tau, "inf": math.inf, "True": True, "False": False}

BINARY_OPERATORS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow,
}
UNARY_OPERATORS = {ast.UAdd: operator.pos, ast.USub: operator.neg, ast.Not: operator.not_}
COMPARISONS = {
    ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt, ast.LtE: operator.le,
    ast.Gt: operator.gt, ast.GtE: operator.ge,
}


# ---------------------------------------------------------------- the evaluator
def _check_size(value):
    if isinstance(value, int) and not isinstance(value, bool) and value.bit_length() > MAX_INTEGER_BITS:
        raise CalculatorError("number too large")
    if isinstance(value, (list, tuple, range)) and len(value) > MAX_SEQUENCE_LENGTH:
        raise CalculatorError("list too long")
    return value


def _evaluate(node, variables: dict):
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.Name):
        if node.id in variables:
            return variables[node.id]
        if node.id in CONSTANTS:
            return CONSTANTS[node.id]
        raise CalculatorError(f"unknown name '{node.id}'")
    if isinstance(node, ast.BinOp) and type(node.op) in BINARY_OPERATORS:
        left, right = _evaluate(node.left, variables), _evaluate(node.right, variables)
        if isinstance(node.op, ast.Pow) and isinstance(right, (int, float)) and abs(right) > MAX_EXPONENT:
            raise CalculatorError(f"exponent is limited to {MAX_EXPONENT}")
        if isinstance(left, (list, tuple)) or isinstance(right, (list, tuple)):
            raise CalculatorError("no arithmetic on whole lists; use a list comprehension")
        return _check_size(BINARY_OPERATORS[type(node.op)](left, right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in UNARY_OPERATORS:
        return UNARY_OPERATORS[type(node.op)](_evaluate(node.operand, variables))
    if isinstance(node, ast.Compare) and all(type(op) in COMPARISONS for op in node.ops):
        left = _evaluate(node.left, variables)
        for comparison, right_node in zip(node.ops, node.comparators):
            right = _evaluate(right_node, variables)
            if not COMPARISONS[type(comparison)](left, right):
                return False
            left = right
        return True
    if isinstance(node, ast.BoolOp):
        values = [_evaluate(value, variables) for value in node.values]
        return all(values) if isinstance(node.op, ast.And) else any(values)
    if isinstance(node, ast.IfExp):
        return _evaluate(node.body if _evaluate(node.test, variables) else node.orelse, variables)
    if isinstance(node, (ast.List, ast.Tuple)):
        return _check_size([_evaluate(element, variables) for element in node.elts])
    if isinstance(node, ast.Subscript):
        container = _evaluate(node.value, variables)
        index = _evaluate(node.slice, variables)
        return container[int(index)]
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in FUNCTIONS and not node.keywords:
        arguments = [_evaluate(argument, variables) for argument in node.args]
        return _check_size(FUNCTIONS[node.func.id](*arguments))
    if isinstance(node, (ast.ListComp, ast.GeneratorExp)) and len(node.generators) == 1:
        generator = node.generators[0]
        if not isinstance(generator.target, ast.Name) or generator.is_async:
            raise CalculatorError("only simple comprehensions like [x**2 for x in range(5)]")
        results = []
        for item in _evaluate(generator.iter, variables):
            inner = {**variables, generator.target.id: item}
            if all(_evaluate(condition, inner) for condition in generator.ifs):
                results.append(_evaluate(node.elt, inner))
                if len(results) > MAX_SEQUENCE_LENGTH:
                    raise CalculatorError("list too long")
        return results
    raise CalculatorError(f"not allowed: {ast.dump(node)[:60]}")


def _format(value) -> str:
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            return str(value)
        return f"{value:.10g}"
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(_format(item) for item in value) + "]"
    return str(value)


def calculate(lines: list[str]) -> list[str]:
    """Evaluates the lines in order. `name = expression` stores a variable for later lines.
    Every line gets a result or an error; one bad line does not stop the others."""
    if isinstance(lines, str):
        lines = [lines]
    variables: dict = {}
    results = []
    for line in list(lines)[:MAX_LINES]:
        line = str(line).strip()[:MAX_LINE_LENGTH]
        if not line:
            continue
        try:
            tree = ast.parse(line, mode="exec")
            if len(tree.body) != 1:
                raise CalculatorError("one expression or assignment per line")
            statement = tree.body[0]
            if isinstance(statement, ast.Assign) and len(statement.targets) == 1 and isinstance(statement.targets[0], ast.Name):
                name = statement.targets[0].id
                if name in FUNCTIONS or name in CONSTANTS:
                    raise CalculatorError(f"'{name}' is a reserved name")
                variables[name] = _evaluate(statement.value, variables)
                results.append(f"{name} = {_format(variables[name])}")
            elif isinstance(statement, ast.Expr):
                results.append(f"{line} = {_format(_evaluate(statement.value, variables))}")
            else:
                raise CalculatorError("only expressions and simple assignments")
        except (CalculatorError, SyntaxError, ArithmeticError, ValueError, TypeError, IndexError, KeyError,
                statistics.StatisticsError) as error:
            results.append(f"{line} -> ERROR: {error}")
    return results


TOOL_DESCRIPTION = (
    "A precise calculator. ALWAYS use it for every number you show (quiz answers, tables, worked examples, "
    "probabilities): never do arithmetic in your head. Give several lines at once; `name = expression` stores a "
    "variable for later lines. Allowed: + - * / // % **, comparisons, lists, [f(x) for x in range(n)], and "
    "sqrt exp log ln log10 sin cos tan asin acos atan degrees radians floor ceil round abs min max sum factorial "
    "comb perm erf mean median stdev pstdev variance normal_pdf(x, mean, sd) normal_cdf(x, mean, sd) "
    "binomial_pmf(k, n, p) binomial_cdf(k, n, p), constants pi e. Example: "
    '["fixed = 3000", "profit_a = (10 - 4) * 900 - fixed", "profit_b = (10 - 6) * 900", "profit_b - profit_a"]'
)
