# career-coach-chatbot
Career Coach Chatbot from Tech Fleet

A closed-RAG career-coaching application grounded **only** in public labor-market
data (U.S. DOL O\*NET and BLS OEWS) and the Tech Fleet Skills & Practices Framework.
Answers are assembled from retrieved, cited source records — never from open-web or
model knowledge — and the app refuses honestly when the grounded data does not cover
a question.

## Datasets

Machine-readable datasets live under [`data/`](data/) and their ontologies under
[`ontology/`](ontology/). They are generated from public sources by the scripts in
[`tools/`](tools/) and are **regenerated, never hand-edited**.

| Dataset | Path | Source | Docs |
| --- | --- | --- | --- |
| O\*NET 31.0 occupations → curated OWL RDF + JSON | [`data/onet/`](data/onet/) | USDOL/ETA O\*NET 31.0; native IRIs join the wage graph | [`data/onet/README.md`](data/onet/README.md) |
| BLS OEWS national wage estimates (May 2025) → OWL RDF + CSV + JSON | [`data/bls-oews/`](data/bls-oews/) | U.S. BLS OEWS; linked to O\*NET by SOC | [`data/bls-oews/README.md`](data/bls-oews/README.md) |
| Tech Fleet SPF — Company Type + Job Industry → OWL RDF + JSON | [`data/spf/`](data/spf/) | Tech Fleet Skills & Practices Framework | [`data/spf/README.md`](data/spf/README.md) |

The O\*NET set is a **curated projection**: per occupation, the salient cited facts a
coach uses (top-importance skills / knowledge / abilities / work activities, RIASEC
interests, distinctive work styles, work context, Core tasks, Job Zone, related
occupations), with O\*NET's survey psychometrics dropped. Occupation, Element, and Task
resources keep O\*NET's **native** IRIs, so the O\*NET and OEWS graphs join on a shared
occupation node — a single occupation carries both its O\*NET profile and its BLS wage
estimate. See [`data/onet/README.md`](data/onet/README.md).

## Attribution & licensing

Repository **code** is under the MIT License (see [`LICENSE`](LICENSE)). The bundled
**data** carries its own upstream terms, which the MIT license does not override:

- **O\*NET 31.0 Database** — © U.S. Department of Labor, Employment and Training
  Administration (USDOL/ETA), licensed **CC BY 4.0**. This project uses O\*NET content
  and **has modified it** (occupation ratings are flattened into a curated projection —
  top-N salient facts, survey psychometrics dropped — and linked to OEWS wage estimates
  by SOC code). USDOL/ETA has not approved, endorsed, or tested these modifications.
  O\*NET® is a trademark of USDOL/ETA.
  License: <https://www.onetcenter.org/license_db.html>
- **BLS OEWS (May 2025)** — U.S. Bureau of Labor Statistics, Occupational Employment
  and Wage Statistics. A work of the U.S. Government, in the **public domain**.
  Source: <https://www.bls.gov/oes/>
- **Tech Fleet Skills & Practices Framework (SPF)** — licensed **CC BY 4.0**. This
  project links SPF Company Type and Job Industry concepts into the grounding graph.
  Source: <https://techfleetworks.github.io/skills-and-practices-framework>

See each dataset's `README.md` for the full, verbatim attribution and provenance.

## Architecture decisions

Significant decisions are recorded as ADRs under [`docs/adr/`](docs/adr/).

> **Note — IRI namespaces.** The minted IRIs (OEWS individuals, and the O\*NET and SPF
> **projection** terms and fact individuals) use the reserved placeholder domain
> `https://data.example.org/career-coach/` (RFC 2606) and **must be rebased** to the
> project's real namespace before the MCP server serves them. O\*NET's own native
> resource IRIs (Occupation / Element / Task) under `https://www.onetcenter.org/` are
> already real and are left unchanged. See
> [`docs/adr/0001-wage-data-as-owl-rdf.md`](docs/adr/0001-wage-data-as-owl-rdf.md) and
> [`docs/adr/0003-onet-spf-curated-projections.md`](docs/adr/0003-onet-spf-curated-projections.md).
