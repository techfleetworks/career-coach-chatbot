# career-coach-chatbot
Career Coach Chatbot from Tech Fleet

A closed-RAG career-coaching application grounded **only** in public labor-market
data (U.S. DOL O\*NET and BLS OEWS). Answers are assembled from retrieved, cited
source records — never from open-web or model knowledge — and the app refuses
honestly when the grounded data does not cover a question.

## Datasets

Machine-readable datasets live under [`data/`](data/) and their ontologies under
[`ontology/`](ontology/). The BLS OEWS set is generated from public sources by the scripts in
[`tools/`](tools/); the O\*NET set is the official upstream Turtle distribution, bundled
unmodified. Either way the files are **regenerated or re-fetched, never hand-edited**.

| Dataset | Path | Source | Docs |
| --- | --- | --- | --- |
| BLS OEWS national wage estimates (May 2025) → OWL RDF + CSV + JSON | [`data/bls-oews/`](data/bls-oews/) | U.S. BLS OEWS; linked to O\*NET by SOC | [`data/bls-oews/README.md`](data/bls-oews/README.md) |
| O\*NET 31.0 occupation data (MVP table subset) → OWL RDF (Turtle) | [`data/onet/`](data/onet/) | U.S. DOL/ETA O\*NET 31.0, official Turtle distribution | [`data/onet/README.md`](data/onet/README.md) |

## Attribution & licensing

Repository **code** is under the MIT License (see [`LICENSE`](LICENSE)). The bundled
**data** carries its own upstream terms, which the MIT license does not override:

- **O\*NET 31.0 Database** — © U.S. Department of Labor, Employment and Training
  Administration (USDOL/ETA), licensed **CC BY 4.0**. This project uses O\*NET content
  and **has modified it** (occupation records are re-expressed as RDF resources and
  linked to OEWS wage estimates by SOC code). USDOL/ETA has not approved, endorsed, or
  tested these modifications. O\*NET® is a trademark of USDOL/ETA.
  License: <https://www.onetcenter.org/license_db.html>
- **BLS OEWS (May 2025)** — U.S. Bureau of Labor Statistics, Occupational Employment
  and Wage Statistics. A work of the U.S. Government, in the **public domain**.
  Source: <https://www.bls.gov/oes/>

See [`data/bls-oews/README.md`](data/bls-oews/README.md) for the full, verbatim
attribution statements and the dataset provenance.

## Architecture decisions

Significant decisions are recorded as ADRs under [`docs/adr/`](docs/adr/).

> **Note — IRI namespaces.** The **OEWS-derived** RDF mints IRIs under the reserved
> placeholder domain `https://data.example.org/career-coach/` (RFC 2606), which **must be
> rebased** to the project's real namespace before the MCP server serves them (see
> [`docs/adr/0001-wage-data-as-owl-rdf.md`](docs/adr/0001-wage-data-as-owl-rdf.md)). The
> **O\*NET** Turtle uses its own canonical `https://www.onetcenter.org/` IRIs and is bundled
> unchanged (see [`docs/adr/0002-onet-dataset-scope.md`](docs/adr/0002-onet-dataset-scope.md)).
