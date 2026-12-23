This directory is populated at build time by `packaging/build-python.sh`.

It contains the compiled Next.js standalone server (UI + REST API + MCP endpoint),
the bundled database seed script, `schema.sql` and the MCP stdio bridge. The contents
are git-ignored and shipped inside the `mock-mcp` wheel / sdist on PyPI.
