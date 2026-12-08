#!/usr/bin/env python3
"""
Convert the Tech Fleet Skills & Practices Framework (SPF) **Company Type** and
**Job Industry** data into OWL RDF (TBox + ABox) plus a normalized JSON, for the
closed-RAG career-coaching app's grounding layer.

Scope (confirmed with the project owner): Company Type + Job Industry only. These
two dimensions ground the app's "where will you work" and "how does your background
transfer" guidance:

  * Company Type  -> its key project deliverables and its stakeholders
  * Job Industry  -> transferable technical skills, transferable interpersonal
                     skills, and common job titles

Deliverables, stakeholders, and transferable skills are modeled as a shared,
slug-keyed controlled vocabulary (one individual per slug, reused across types and
industries) rather than duplicated inline.

Usage:
  python -I tools/convert_spf_to_rdf.py <spf_framework_data_dir> <out_root>

<spf_framework_data_dir> must contain company-types.json and job-industries.json
(the SPF published framework-data JSON).

NOTE: minted IRIs use the reserved placeholder domain example.org and MUST be rebased
to the project's real namespace before serving. Rebase = find/replace on BASE.

Source: Tech Fleet Skills & Practices Framework, CC BY 4.0
(https://techfleetworks.github.io/skills-and-practices-framework). This project links
SPF concepts into the career-coaching grounding graph; it does not modify the SPF.
"""
import sys, os, re, json
from rdflib import Graph, Namespace, URIRef, Literal
from rdflib.namespace import RDF, RDFS, OWL, XSD, DCTERMS

if len(sys.argv) != 3:
    sys.exit("usage: python -I tools/convert_spf_to_rdf.py <spf_framework_data_dir> <out_root>")
SRC = sys.argv[1]
OUT_ROOT = sys.argv[2]

BASE = "https://data.example.org/career-coach/"   # PLACEHOLDER - rebase before serving
SPF = Namespace(BASE + "spf/schema#")              # ontology terms (TBox)
ID = Namespace(BASE + "spf/id/")                   # individuals (ABox)
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
SRC_URL = "https://techfleetworks.github.io/skills-and-practices-framework"

_num_prefix = re.compile(r"^\s*\d+[.)]\s*")


def load(name):
    with open(os.path.join(SRC, name), encoding="utf-8") as f:
        return json.load(f)


def parse_titles(raw):
    """SPF stores common job titles as a '1. X\\n2. Y' string -> clean list."""
    if not raw:
        return []
    parts = re.split(r"[\n\r]+", raw) if ("\n" in raw or "\r" in raw) else raw.split(",")
    out = []
    for ppart in parts:
        t = _num_prefix.sub("", ppart).strip().rstrip(".,; ")
        if t:
            out.append(t)
    return out


company_types = load("company-types.json")
job_industries = load("job-industries.json")
print(f"[spf] {len(company_types)} company types, {len(job_industries)} job industries")

# Fail loud if the SPF source schema changed: these verbose, human-authored keys
# (note the double-r "Transferrable") are read by exact name below; a silent rename
# would otherwise emit a CompanyType/JobIndustry with empty facts and exit 0.
_REQ_CT = ["Key Project Deliverables for This Environment", "Stakeholders"]
_REQ_JI = ["Transferrable Technical Skills Coming From This Industry",
           "Transferrable Interpersonal Skills Coming From This Industry",
           "Common Job Titles Within This Industry"]
for _k in _REQ_CT:
    if company_types and _k not in company_types[0]:
        sys.exit(f"FATAL: company-types.json missing expected key {_k!r} (SPF schema changed?)")
for _k in _REQ_JI:
    if job_industries and _k not in job_industries[0]:
        sys.exit(f"FATAL: job-industries.json missing expected key {_k!r} (SPF schema changed?)")

g = Graph()
g.bind("spf", SPF); g.bind("spfid", ID); g.bind("dcterms", DCTERMS); g.bind("rdfs", RDFS)

# shared vocabularies: slug -> label, emitted once
vocab = {"deliverable": {}, "stakeholder": {}, "skill": {}}


def vocab_iri(kind, cls, item):
    """item is {slug,label}; register in the shared vocab and return its IRI."""
    slug = item["slug"]; label = item["label"]
    reg = vocab[kind]
    iri = ID[f"{kind}/{slug}"]
    if slug not in reg:
        reg[slug] = label
        g.add((iri, RDF.type, cls))
        g.add((iri, RDFS.label, Literal(label)))
    return iri


json_company_types, json_job_industries = [], []

# ---- Company Types ----
for ct in company_types:
    slug = ct["slug"]
    iri = ID[f"company-type/{slug}"]
    g.add((iri, RDF.type, SPF.CompanyType))
    g.add((iri, RDFS.label, Literal(ct["Name"])))
    rec = {"slug": slug, "name": ct["Name"], "keyDeliverables": [], "stakeholders": []}
    for d in ct.get("Key Project Deliverables for This Environment", []) or []:
        g.add((iri, SPF.keyDeliverable, vocab_iri("deliverable", SPF.Deliverable, d)))
        rec["keyDeliverables"].append(d["label"])
    for s in ct.get("Stakeholders", []) or []:
        g.add((iri, SPF.stakeholder, vocab_iri("stakeholder", SPF.Stakeholder, s)))
        rec["stakeholders"].append(s["label"])
    json_company_types.append(rec)

# ---- Job Industries ----
for ji in job_industries:
    slug = ji["slug"]
    iri = ID[f"job-industry/{slug}"]
    g.add((iri, RDF.type, SPF.JobIndustry))
    g.add((iri, RDFS.label, Literal(ji["Job Industry Name"])))
    rec = {"slug": slug, "name": ji["Job Industry Name"],
           "transferableTechnicalSkills": [], "transferableInterpersonalSkills": [],
           "commonJobTitles": []}
    for s in ji.get("Transferrable Technical Skills Coming From This Industry", []) or []:
        g.add((iri, SPF.transferableTechnicalSkill, vocab_iri("skill", SPF.TransferableSkill, s)))
        rec["transferableTechnicalSkills"].append(s["label"])
    for s in ji.get("Transferrable Interpersonal Skills Coming From This Industry", []) or []:
        g.add((iri, SPF.transferableInterpersonalSkill, vocab_iri("skill", SPF.TransferableSkill, s)))
        rec["transferableInterpersonalSkills"].append(s["label"])
    for title in parse_titles(ji.get("Common Job Titles Within This Industry", "")):
        g.add((iri, SPF.commonJobTitle, Literal(title)))
        rec["commonJobTitles"].append(title)
    json_job_industries.append(rec)

print(f"[spf] vocab: {len(vocab['deliverable'])} deliverables, "
      f"{len(vocab['stakeholder'])} stakeholders, {len(vocab['skill'])} transferable skills")

# ---- serialize ABox + JSON ----
out_data = os.path.join(OUT_ROOT, "data", "spf")
out_ont = os.path.join(OUT_ROOT, "ontology")
os.makedirs(out_data, exist_ok=True)
os.makedirs(out_ont, exist_ok=True)

ttl_path = os.path.join(out_data, "spf-framework.ttl")
g.serialize(ttl_path, format="turtle")
print(f"[ttl ] {ttl_path}  ({len(g)} triples)")

json_path = os.path.join(out_data, "spf-framework.json")
with open(json_path, "w", encoding="utf-8") as f:
    json.dump({"source": "Tech Fleet Skills & Practices Framework", "license": "CC BY 4.0",
               "sourceUrl": SRC_URL, "companyTypes": json_company_types,
               "jobIndustries": json_job_industries}, f, indent=2, ensure_ascii=False)
print(f"[json] {json_path}")

# ---- ontology (TBox) ----
o = Graph()
o.bind("spf", SPF); o.bind("owl", OWL); o.bind("dcterms", DCTERMS); o.bind("rdfs", RDFS)
ont = URIRef(str(SPF).rstrip("#"))
o.add((ont, RDF.type, OWL.Ontology))
o.add((ont, RDFS.label, Literal("Tech Fleet SPF (Company Type + Job Industry) ontology")))
o.add((ont, DCTERMS.description, Literal(
    "A small OWL ontology for the Tech Fleet Skills & Practices Framework Company Type "
    "and Job Industry dimensions, used to ground career-coaching guidance.")))
o.add((ont, DCTERMS.source, Literal("Tech Fleet Skills & Practices Framework")))
o.add((ont, DCTERMS.license, URIRef(LICENSE_URL)))

for cls, lbl, cmt in [
    (SPF.CompanyType, "Company Type", "A work environment type (In-house, Agency, Freelance/Consulting, Startup)."),
    (SPF.JobIndustry, "Job Industry", "A prior industry a person may be transitioning from."),
    (SPF.Deliverable, "Deliverable", "A key project deliverable produced in a company-type environment."),
    (SPF.Stakeholder, "Stakeholder", "A stakeholder served in a company-type environment."),
    (SPF.TransferableSkill, "Transferable Skill", "A skill transferable from a job industry into tech work."),
]:
    o.add((cls, RDF.type, OWL.Class))
    o.add((cls, RDFS.label, Literal(lbl)))
    o.add((cls, RDFS.comment, Literal(cmt)))

for name, (lbl, dom, rng) in {
    "keyDeliverable": ("key deliverable", SPF.CompanyType, SPF.Deliverable),
    "stakeholder": ("stakeholder", SPF.CompanyType, SPF.Stakeholder),
    "transferableTechnicalSkill": ("transferable technical skill", SPF.JobIndustry, SPF.TransferableSkill),
    "transferableInterpersonalSkill": ("transferable interpersonal skill", SPF.JobIndustry, SPF.TransferableSkill),
}.items():
    pr = SPF[name]
    o.add((pr, RDF.type, OWL.ObjectProperty))
    o.add((pr, RDFS.label, Literal(lbl)))
    o.add((pr, RDFS.domain, dom))
    o.add((pr, RDFS.range, rng))

pr = SPF.commonJobTitle
o.add((pr, RDF.type, OWL.DatatypeProperty))
o.add((pr, RDFS.label, Literal("common job title")))
o.add((pr, RDFS.domain, SPF.JobIndustry))
o.add((pr, RDFS.range, XSD.string))

ont_path = os.path.join(out_ont, "spf.ttl")
o.serialize(ont_path, format="turtle")
print(f"[ont ] {ont_path}  ({len(o)} triples)")

# ---- validate ----
for path in (ttl_path, ont_path):
    g2 = Graph(); g2.parse(path, format="turtle")
    print(f"[valid] {os.path.basename(path)} re-parsed OK -> {len(g2)} triples")

print("\n==== SUMMARY ====")
print(f"company types          : {len(json_company_types)}")
print(f"job industries         : {len(json_job_industries)}")
print(f"deliverables (vocab)   : {len(vocab['deliverable'])}")
print(f"stakeholders (vocab)   : {len(vocab['stakeholder'])}")
print(f"transferable skills    : {len(vocab['skill'])}")
print(f"data triples (ABox)    : {len(g)}")
print(f"ontology triples (TBox): {len(o)}")
