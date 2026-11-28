# Product overview

CodeScope helps a developer answer “what handles this request?” at a specific GitHub commit. It is a local static analyzer paired with a browser-based reader for its JSON output.

For the bundled products example, select the API call in the graph. The confirmed trace reaches `GET /api/products`, its registered handler, `listProducts`, and the Prisma `Product` model. Inspect the API-to-route edge to see the fetch expression, router registration, mount, and listener that support the match. Starting at the Express route shows the downstream portion independently.

Use the same workflow with an imported report. Candidate edges identify possible matches. Typed ambiguity reasons explain competing registrations and incomplete dispatch. Unresolved connections appear on their source node. The coverage panel counts discovered calls with confirmed routes and reports unsupported or skipped patterns by layer.

The unit of analysis is one snapshot. A confirmed relationship describes a supported static binding at that revision. Request parameters, runtime configuration, and executed branches still determine what happens to an individual request.
