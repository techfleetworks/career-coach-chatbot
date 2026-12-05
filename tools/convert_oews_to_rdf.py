#!/usr/bin/env python3
"""
Convert the BLS OEWS national XLSX into machine-readable datasets:
  1. clean CSV   (faithful tabular re-export)
  2. clean JSON  (typed records, parsed wage object + data flags + O*NET links)
  3. OWL ontology (TBox) in Turtle
  4. RDF data    (ABox) in Turtle, each wage estimate linked to the O*NET
     occupation(s) it is about, by SOC code.

Sources are CC BY 4.0 (BLS OEWS public domain; O*NET USDOL/ETA).

Usage:
  python tools/convert_oews_to_rdf.py <oews_xlsx> <onet_Occupation.rdf> <out_root>

NOTE: base IRIs below use the reserved placeholder domain example.org and MUST
be rebased to the project's real namespace before publishing. Rebasing is a
find/replace on BASE.
"""
import sys, os, json, csv, datetime
import openpyxl
from rdflib import Graph, Namespace, URIRef, Literal
from rdflib.namespace import RDF, RDFS, OWL, XSD, DCTERMS

OEWS_XLSX = sys.argv[1]
ONET_OCC_RDF = sys.argv[2]
OUT_ROOT = sys.argv[3]

# --- namespaces (PLACEHOLDER base — rebase before publishing) ---
BASE = "https://data.example.org/career-coach/"
OEWS = Namespace(BASE + "oews/schema#")   # ontology terms (TBox)
ID = Namespace(BASE + "oews/id/")         # individuals (ABox)
ONET = Namespace("https://www.onetcenter.org/rdf/schema/onet/")
RELEASE = "May 2025"
RELEASE_SLUG = "2025-05"

# field -> (ontology property localname, xsd type, rdfs label)
WAGE_FIELDS = {
    "TOT_EMP":   ("totalEmployment", XSD.integer, "Total employment"),
    "EMP_PRSE":  ("employmentPRSE", XSD.decimal, "Employment PRSE (%)"),
    "H_MEAN":    ("hourlyMeanWage", XSD.decimal, "Mean hourly wage (USD)"),
    "A_MEAN":    ("annualMeanWage", XSD.decimal, "Mean annual wage (USD)"),
    "MEAN_PRSE": ("meanWagePRSE", XSD.decimal, "Mean wage PRSE (%)"),
    "H_PCT10":   ("hourlyPct10", XSD.decimal, "Hourly 10th percentile wage (USD)"),
    "H_PCT25":   ("hourlyPct25", XSD.decimal, "Hourly 25th percentile wage (USD)"),
    "H_MEDIAN":  ("hourlyMedianWage", XSD.decimal, "Hourly median wage (USD)"),
    "H_PCT75":   ("hourlyPct75", XSD.decimal, "Hourly 75th percentile wage (USD)"),
    "H_PCT90":   ("hourlyPct90", XSD.decimal, "Hourly 90th percentile wage (USD)"),
    "A_PCT10":   ("annualPct10", XSD.decimal, "Annual 10th percentile wage (USD)"),
    "A_PCT25":   ("annualPct25", XSD.decimal, "Annual 25th percentile wage (USD)"),
    "A_MEDIAN":  ("annualMedianWage", XSD.decimal, "Annual median wage (USD)"),
    "A_PCT75":   ("annualPct75", XSD.decimal, "Annual 75th percentile wage (USD)"),
    "A_PCT90":   ("annualPct90", XSD.decimal, "Annual 90th percentile wage (USD)"),
}

def parse_val(v):
    """Return (number|None, flag|None). OEWS special codes: * ** # ~"""
    if v is None or v == "":
        return (None, None)
    if isinstance(v, (int, float)):
        return (v, None)
    s = str(v).strip()
    codes = {"*": "wage_not_available", "**": "emp_not_available",
             "#": "top_coded", "~": "low_reporting"}
    if s in codes:
        return (None, codes[s])
    try:
        return (float(s), None)
    except ValueError:
        return (None, "unparsed:" + s)

# ---------- read xlsx ----------
wb = openpyxl.load_workbook(OEWS_XLSX, read_only=True, data_only=True)
ws = wb["national_M2025_dl"]
it = ws.iter_rows(values_only=True)
header = list(next(it))
rows = [list(r) for r in it]
idx = {h: i for i, h in enumerate(header)}
print(f"[read] {len(rows)} rows, {len(header)} cols")

# ---------- O*NET SOC -> occupation IRI map ----------
print("[onet] parsing Occupation.rdf ...")
og = Graph()
og.parse(ONET_OCC_RDF, format="xml")
soc7_to_onet = {}
for occ, soc in og.subject_objects(ONET.onetSOCCode):
    soc7 = str(soc)[:7]  # "11-1011.00" -> "11-1011"
    soc7_to_onet.setdefault(soc7, []).append(occ)
print(f"[onet] {len(soc7_to_onet)} SOC codes mapped from {len(set(og.subjects(RDF.type, ONET.Occupation)))} occupations")

# ---------- clean CSV (faithful) ----------
out_data = os.path.join(OUT_ROOT, "data", "bls-oews")
out_ont = os.path.join(OUT_ROOT, "ontology")
os.makedirs(out_data, exist_ok=True)
os.makedirs(out_ont, exist_ok=True)

csv_path = os.path.join(out_data, f"oews-national-{RELEASE_SLUG}.csv")
with open(csv_path, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(header)
    w.writerows(rows)
print(f"[csv] {csv_path}")

# ---------- clean JSON + RDF data ----------
dg = Graph()
dg.bind("oews", OEWS); dg.bind("onet", ONET); dg.bind("dcterms", DCTERMS)
json_records = []
n_linked = n_detailed = n_topcoded = n_wage_na = 0

for r in rows:
    occ_code = str(r[idx["OCC_CODE"]]).strip()
    level = str(r[idx["O_GROUP"]]).strip()
    title = r[idx["OCC_TITLE"]]
    est = ID[f"wage/national/{RELEASE_SLUG}/{occ_code}"]
    rec = {"socCode": occ_code, "occupationTitle": title, "socGroupLevel": level,
           "area": "U.S.", "release": RELEASE, "wages": {}, "flags": [], "onetOccupations": []}

    dg.add((est, RDF.type, OEWS.WageEstimate))
    dg.add((est, OEWS.socCode, Literal(occ_code)))
    dg.add((est, OEWS.occupationTitle, Literal(title)))
    dg.add((est, OEWS.socGroupLevel, Literal(level)))
    dg.add((est, OEWS.area, Literal("U.S.")))
    dg.add((est, OEWS.release, Literal(RELEASE)))

    topcoded = False
    for col, (prop, xsd, _label) in WAGE_FIELDS.items():
        num, flag = parse_val(r[idx[col]])
        if num is not None:
            if xsd == XSD.integer:
                dg.add((est, OEWS[prop], Literal(int(num), datatype=XSD.integer)))
                rec["wages"][prop] = int(num)
            else:
                dg.add((est, OEWS[prop], Literal(round(float(num), 2), datatype=XSD.decimal)))
                rec["wages"][prop] = round(float(num), 2)
        elif flag:
            rec["flags"].append(f"{col}:{flag}")
            if flag == "top_coded":
                topcoded = True
            if col == "A_MEAN" and flag == "wage_not_available":
                n_wage_na += 1
    if topcoded:
        dg.add((est, OEWS.topCodedWage, Literal(True)))
        n_topcoded += 1

    # annual/hourly-only release flags
    if str(r[idx["ANNUAL"]]).strip().upper() == "TRUE":
        dg.add((est, OEWS.annualWageOnly, Literal(True))); rec["annualWageOnly"] = True
    if str(r[idx["HOURLY"]]).strip().upper() == "TRUE":
        dg.add((est, OEWS.hourlyWageOnly, Literal(True))); rec["hourlyWageOnly"] = True

    # link to O*NET occupation(s) by SOC
    for onet_occ in soc7_to_onet.get(occ_code, []):
        dg.add((est, OEWS.aboutOnetOccupation, onet_occ))
        rec["onetOccupations"].append(str(onet_occ))
    if rec["onetOccupations"]:
        n_linked += 1
    if level == "detailed":
        n_detailed += 1
    json_records.append(rec)

json_path = os.path.join(out_data, f"oews-national-{RELEASE_SLUG}.json")
with open(json_path, "w", encoding="utf-8") as f:
    json.dump({"release": RELEASE, "area": "U.S.", "source": "BLS OEWS",
               "license": "Public domain (U.S. BLS)", "recordCount": len(json_records),
               "records": json_records}, f, indent=2)
print(f"[json] {json_path}")

ttl_path = os.path.join(out_data, f"oews-national-{RELEASE_SLUG}.ttl")
dg.serialize(ttl_path, format="turtle")
print(f"[ttl ] {ttl_path}  ({len(dg)} triples)")

# ---------- ontology (TBox) ----------
o = Graph()
o.bind("oews", OEWS); o.bind("onet", ONET); o.bind("owl", OWL)
o.bind("dcterms", DCTERMS); o.bind("rdfs", RDFS)
ont = URIRef(str(OEWS).rstrip("#"))
o.add((ont, RDF.type, OWL.Ontology))
o.add((ont, RDFS.label, Literal("BLS OEWS wage ontology")))
o.add((ont, DCTERMS.description, Literal(
    "A small OWL ontology for U.S. BLS Occupational Employment and Wage Statistics "
    "(OEWS) wage estimates, keyed to occupations by SOC code and linked to O*NET "
    "occupations via oews:aboutOnetOccupation.")))
o.add((ont, DCTERMS.source, Literal("U.S. Bureau of Labor Statistics, OEWS, " + RELEASE)))
o.add((ont, DCTERMS.license, URIRef("https://creativecommons.org/publicdomain/mark/1.0/")))

WE = OEWS.WageEstimate
o.add((WE, RDF.type, OWL.Class))
o.add((WE, RDFS.label, Literal("Wage Estimate")))
o.add((WE, RDFS.comment, Literal("One OEWS employment-and-wage estimate for an occupation "
    "in a given area and release (here: U.S. national, cross-industry, " + RELEASE + ").")))

aboutOcc = OEWS.aboutOnetOccupation
o.add((aboutOcc, RDF.type, OWL.ObjectProperty))
o.add((aboutOcc, RDFS.label, Literal("about O*NET occupation")))
o.add((aboutOcc, RDFS.comment, Literal("Links a wage estimate to the O*NET occupation(s) "
    "sharing its 6-digit SOC code (OEWS SOC -> O*NET onetSOCCode first 7 chars).")))
o.add((aboutOcc, RDFS.domain, WE))
o.add((aboutOcc, RDFS.range, ONET.Occupation))

STR_PROPS = {
    "socCode": "SOC code (6-digit SOC or OEWS-specific code)",
    "occupationTitle": "Occupation title",
    "socGroupLevel": "SOC level: total, major, minor, broad, or detailed",
    "area": "Geographic area for the estimate",
    "release": "OEWS release the estimate is from",
}
for p, label in STR_PROPS.items():
    o.add((OEWS[p], RDF.type, OWL.DatatypeProperty))
    o.add((OEWS[p], RDFS.label, Literal(label)))
    o.add((OEWS[p], RDFS.domain, WE))
    o.add((OEWS[p], RDFS.range, XSD.string))

for col, (prop, xsd, label) in WAGE_FIELDS.items():
    o.add((OEWS[prop], RDF.type, OWL.DatatypeProperty))
    o.add((OEWS[prop], RDFS.label, Literal(label)))
    o.add((OEWS[prop], RDFS.domain, WE))
    o.add((OEWS[prop], RDFS.range, xsd))

for p, label in {
    "topCodedWage": "True if a wage field was top-coded (>= $115.00/hr or $239,200/yr); the numeric value is suppressed.",
    "annualWageOnly": "True if OEWS releases only annual wages for this occupation.",
    "hourlyWageOnly": "True if OEWS releases only hourly wages for this occupation.",
}.items():
    o.add((OEWS[p], RDF.type, OWL.DatatypeProperty))
    o.add((OEWS[p], RDFS.label, Literal(label)))
    o.add((OEWS[p], RDFS.domain, WE))
    o.add((OEWS[p], RDFS.range, XSD.boolean))

ont_path = os.path.join(out_ont, "oews.ttl")
o.serialize(ont_path, format="turtle")
print(f"[ont ] {ont_path}  ({len(o)} triples)")

# ---------- validate: re-parse outputs ----------
for p in (ttl_path, ont_path):
    g2 = Graph(); g2.parse(p, format="turtle")
    print(f"[valid] {os.path.basename(p)} re-parsed OK -> {len(g2)} triples")

print("\n==== SUMMARY ====")
print(f"rows total              : {len(rows)}")
print(f"detailed-level rows     : {n_detailed}")
print(f"linked to >=1 O*NET occ : {n_linked}")
print(f"top-coded wage rows     : {n_topcoded}")
print(f"A_MEAN not available    : {n_wage_na}")
print(f"data triples            : {len(dg)}")
print(f"ontology triples        : {len(o)}")
