# Fidelity fixtures

- `utf8-lf.txt` is UTF-8 without a BOM and uses LF.
- `utf8-bom-crlf.expected.hex` records the exact bytes for `café\r\n雪\r\n` with a UTF-8 BOM. The byte-level unit test constructs and compares this fixture so checkout line-ending settings cannot rewrite it silently.
