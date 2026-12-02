"""Secret redaction for log text, shared by the logs tool and the Pi's release runner. Standard library only: the
runner (deploy/pi-hub-release) loads this file by path from the live release to redact the log tail it keeps when a
release fails, so it must import nothing from home_mcp."""
import re

MAX_LINE = 1000
MAX_SCAN = 65_536  # a backstop on regex work; far beyond MAX_LINE, so nothing near the cut is ever returned
# Secret-like names, matched as the word itself at any non-alphanumeric boundary, so the last part of a compound
# name counts too (access_token, client_secret, FOO_API_KEY, x-hub-mac-key, --password).
SECRET_WORD = r"(?:authorization|bearer|api[_-]?key|key|token|secret|password|passwd|pin)"
# In a URL query, signatures and one-time codes are secrets too; elsewhere "code" is usually an exit or HTTP code.
QUERY_WORD = rf"(?:{SECRET_WORD}|sig|signature|code)"


def _opaque(m: re.Match) -> str:
    """A long run of token characters is a secret when it mixes letters and digits; a 40-hex commit SHA is kept."""
    run = m.group(0)
    if re.fullmatch(r"[0-9a-f]{40}", run) or not (re.search(r"\d", run) and re.search(r"[A-Za-z]", run)):
        return run
    return "[redacted]"


def _hidden(value: str) -> str:
    """A secret value replaced: a quoted one keeps its quotes; a bare one is hidden up to whitespace, a quote, a
    comma or a semicolon, and only closing brackets at its very end are put back ({'token': x}), so a value such as
    ab}cd is hidden whole."""
    if value[0] in "\"'":
        return value[0] + "[redacted]" + value[0]
    tail = re.search(r"[}\])]*$", value).group(0)
    return "[redacted]" + tail


# Every pattern starts a match only at a boundary and scans forward once, so the work is linear in the line.
REDACTIONS = [
    (re.compile(r"(?i)\b(bearer|basic)\s+[^\s\"',;]+"), r"\1 [redacted]"),
    # URL query parameters: the value ends at the next &, so the other parameters stay readable.
    (re.compile(rf"(?i)([?&][A-Za-z0-9_-]*?(?<![A-Za-z0-9]){QUERY_WORD}=)[^&\s]+"), r"\1[redacted]"),
    # Anywhere else: the key (bare, or quoted as in JSON and Python reprs, where its closing quote comes before the
    # separator), then ":" or "=" or a space, then the value. A quoted value is hidden whole, spaces and all
    # (password="two words", {'password': 'x'}); a bare one runs to whitespace, a quote, a comma, a semicolon or a
    # closing bracket at its end, so a password with & or } inside is hidden whole. A value the query rule already replaced is left alone.
    (re.compile(rf"(?i)(?<![A-Za-z0-9])({SECRET_WORD})([\"']?\s*[:=]\s*|\s+)(?!\[redacted\])"
                r"(\"[^\"]*\"?|'[^']*'?|[^\s\"',;]+)"),
     lambda m: m.group(1) + m.group(2) + _hidden(m.group(3))),
    # Long opaque tokens, judged whole by _opaque. Path segments and dotted names are not runs on their own.
    (re.compile(r"(?<![/\w.-])[A-Za-z0-9+_-]{40,}={0,2}"), _opaque),
]


CUT_MARK = " [cut]"


def redact_line(line: str) -> tuple[str, bool]:
    """One log line with secret values replaced, then cut to MAX_LINE characters: redacting the whole line first
    means a cut can never leave part of a secret behind. Returns the line and whether any of it was cut; a cut line
    ends with " [cut]"."""
    cut = False
    if len(line) > MAX_SCAN:
        cut = True
        # Redacting a long secret shortens the line and can pull text near the cut into what is returned, so drop
        # the token the cut split rather than risk returning part of it.
        head = line[:MAX_SCAN]
        cut = max(head.rfind(" "), head.rfind("\t"))
        line = (head[:cut] if cut > 0 else "") + " [truncated]"
    for pattern, repl in REDACTIONS:
        line = pattern.sub(repl, line)
    if len(line) > MAX_LINE:
        line, cut = line[:MAX_LINE - len(CUT_MARK)] + CUT_MARK, True
    return line, cut


def redact(line: str) -> str:
    return redact_line(line)[0]
