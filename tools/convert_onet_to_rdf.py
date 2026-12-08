#!/usr/bin/env python3
"""
Convert the O*NET 31.0 Turtle database into a COMPACT, CITED curated projection
for the closed-RAG career-coaching app's grounding layer.

This is NOT a format re-serialization. O*NET ships ~460 MB of Turtle whose rating
records are heavily reified and carry survey psychometrics (standard error, CI
bounds, sample n, update dates). This tool keeps, per occupation, only the
*salient, citeable* facts a coach needs and drops the statistical metadata:

  * core identity : onetSOCCode, title, description                 (native O*NET IRIs/preds)
  * important     : top-N Skills / Knowledge / Abilities / Work Activities  (Importance, scale IM)
  * distinctive   : top-N Work Styles                                (Distinctiveness Rank, scale DR)
  * interests     : all 6 RIASEC Occupational Interests              (scale OI)
  * work context  : top-N context features                          (scale CX)
  * core tasks    : up to N tasks flagged taskType = "Core"
  * job zone      : the O*NET Job Zone (preparation level 1-5) + label
  * related occ   : up to N related occupations (native IRIs)

Each flattened fact keeps its measured value (importance / rank / level) and a
denormalized human label so a retrieved fact is self-describing for citation.

Occupation / Element / Task IRIs are O*NET's OWN native resource IRIs, so this
graph JOINS the OEWS wage graph (which links oews:aboutOnetOccupation -> the same
native Occupation IRI). Only the flattened "fact" individuals and the projection
predicates are minted under the career-coach namespace.

Honest scope limits (see data/onet/README.md): Work Values are NOT ingestible
(O*NET ships no WorkValuesRating file); Specific Interest Areas, Transferable
Skills, detailed Education categories, and Training & Experience are deferred.

Usage:
  python -I tools/convert_onet_to_rdf.py <onet_turtle_dir> <out_root>

NOTE: minted IRIs use the reserved placeholder domain example.org and MUST be
rebased to the project's real namespace before serving. Rebase = find/replace BASE.

Source: O*NET 31.0 Database (August 2026), USDOL/ETA, CC BY 4.0. Modified: facts
re-expressed as a curated RDF projection; USDOL/ETA has not reviewed or endorsed
these modifications. O*NET(R) is a trademark of USDOL/ETA.
"""
import sys, os, re, json
from rdflib import Graph, Namespace, URIRef, Literal
from rdflib.namespace import RDF, RDFS, OWL, XSD, DCTERMS

if len(sys.argv) != 3:
    sys.exit("usage: python -I tools/convert_onet_to_rdf.py <onet_turtle_dir> <out_root>")
TTL_DIR = sys.argv[1]
OUT_ROOT = sys.argv[2]

# ---- how many of each to keep per occupation (tune here) ----
TOP = {
    "skill": 7, "knowledge": 7, "ability": 7, "workActivity": 7,
    "workStyle": 6, "workContext": 6, "coreTask": 12, "related": 10,
}

# ---- namespaces ----
BASE = "https://data.example.org/career-coach/"   # PLACEHOLDER - rebase before serving
CC = Namespace(BASE + "onet/schema#")             # curated projection terms (TBox)
ID = Namespace(BASE + "onet/id/")                 # minted flattened-fact individuals
RES = Namespace("https://www.onetcenter.org/rdf/resources/onet/")  # O*NET native resources
ONET = Namespace("https://www.onetcenter.org/rdf/schema/onet/")    # O*NET native schema

RELEASE = "O*NET 31.0"
RELEASE_DATE = "August 2026"

# Which hasRating target types we attribute back to an occupation.
RATING_TYPES = ("EssentialSkillsRating", "KnowledgeRating", "AbilitiesRating",
                "WorkActivitiesRating", "WorkStylesRating", "WorkContextRating",
                "CareerInterestTypesRating", "JobZoneRating")
_rating_prefix_re = re.compile(r"<((?:" + "|".join(RATING_TYPES) + r")/[0-9a-f-]+)>")
_task_re = re.compile(r"<(Task/[0-9a-f-]+)>")
_occ_re = re.compile(r"<(Occupation/[0-9a-f-]+)>")
_iri_re = re.compile(r"<([^>]+)>")
_soc_re = re.compile(r':onetSOCCode "([^"]*)"')
_title_re = re.compile(r':title "((?:[^"\\]|\\.)*)"')
_desc_re = re.compile(r':description "((?:[^"\\]|\\.)*)"')
_dv_re = re.compile(r':dataValue "([^"]+)"')
_suppress_re = re.compile(r":recommendSuppress (true|false)")
_notrel_re = re.compile(r":notRelevant (true|false)")
_eid_re = re.compile(r':elementID "([^"]*)"')
_ename_re = re.compile(r':elementName "((?:[^"\\]|\\.)*)"')
_task_text_re = re.compile(r':task "((?:[^"\\]|\\.)*)"')
_tasktype_re = re.compile(r':taskType "([^"]*)"')
_scaleid_re = re.compile(r':scaleID "([^"]*)"')
_jobzone_num_re = re.compile(r":jobZone (\d+)")
_name_re = re.compile(r':name "((?:[^"\\]|\\.)*)"')


def unescape(s):
    if s is None:
        return s
    return (s.replace('\\"', '"').replace("\\n", "\n").replace("\\r", "\r")
             .replace("\\t", "\t").replace("\\\\", "\\"))


def blocks(path):
    """Stream a regularly-formatted O*NET Turtle file one subject-block at a time.
    O*NET's generator writes single-line literals and terminates each subject with
    ' .', so a block ends on the first line whose stripped text ends with '.'.

    Fails LOUD on anything that would silently drop or mis-split a statement: a
    non-header line encountered outside a block (a dropped continuation), a block that
    does not start with '<' or end with '.', or an unterminated final block. For a
    closed-RAG grounding set, a silent mis-parse that still emits valid Turtle is the
    dangerous failure, so we refuse to continue past it."""
    buf = []
    with open(path, "r", encoding="utf-8") as f:
        for lineno, line in enumerate(f, 1):
            if not buf:
                ls = line.strip()
                if ls == "" or ls.startswith(("PREFIX", "BASE", "@prefix", "@base")):
                    continue
                if ls[0] != "<":
                    raise ValueError(f"{os.path.basename(path)}:{lineno}: line outside any subject "
                                     f"block (possible mis-split / dropped continuation): {ls[:70]!r}")
            buf.append(line)
            if line.rstrip().endswith("."):
                block = "".join(buf)
                if not block.lstrip().startswith("<") or not block.rstrip().endswith("."):
                    raise ValueError(f"{os.path.basename(path)}: malformed block ending at line {lineno}")
                yield block
                buf = []
    if buf and "".join(buf).strip():
        raise ValueError(f"{os.path.basename(path)}: unterminated final block (missing '.')")


def subject(block):
    m = _iri_re.search(block)
    return m.group(1) if m else None   # e.g. "Occupation/<uuid>"


def p(root, *parts):
    return os.path.join(root, *parts)


print(f"[onet] source: {TTL_DIR}")
print(f"[onet] release: {RELEASE} ({RELEASE_DATE}), CC BY 4.0")

# ---------------------------------------------------------------------------
# Phase 0 - small reference files loaded whole
# ---------------------------------------------------------------------------
# Scales: scaleID -> local "Scale/uuid"
scale_by_id = {}
for b in blocks(p(TTL_DIR, "Scale.ttl")):
    sid = _scaleid_re.search(b)
    if sid:
        scale_by_id[sid.group(1)] = subject(b)
SCALE_IM = scale_by_id.get("IM")
SCALE_OI = scale_by_id.get("OI")
SCALE_DR = scale_by_id.get("DR")
SCALE_CX = scale_by_id.get("CX")
print(f"[scale] IM={SCALE_IM} OI={SCALE_OI} DR={SCALE_DR} CX={SCALE_CX}")
for nm, v in (("IM", SCALE_IM), ("OI", SCALE_OI), ("DR", SCALE_DR), ("CX", SCALE_CX)):
    if not v:
        sys.exit(f"FATAL: scale {nm} not found in Scale.ttl")

# Elements: local "Element/uuid" -> (elementID, elementName)
elem = {}
for b in blocks(p(TTL_DIR, "Element.ttl")):
    s = subject(b)
    eid = _eid_re.search(b)
    en = _ename_re.search(b)
    elem[s] = (eid.group(1) if eid else "", unescape(en.group(1)) if en else "")
print(f"[elem ] {len(elem)} elements")

# Job zones: local "JobZone/uuid" -> (zoneNumber:int, name:str)
jobzone = {}
for b in blocks(p(TTL_DIR, "JobZone.ttl")):
    s = subject(b)
    num = _jobzone_num_re.search(b)
    nm = _name_re.search(b)
    jobzone[s] = (int(num.group(1)) if num else None, unescape(nm.group(1)) if nm else "")
print(f"[zone ] {len(jobzone)} job zones")

# ---------------------------------------------------------------------------
# Phase 1 - stream Occupation.ttl: core facts + link maps
# ---------------------------------------------------------------------------
occ = {}             # "Occupation/uuid" -> dict(soc,title,desc,tasks:set,related:list)
rating_owner = {}    # "RatingType/uuid" -> "Occupation/uuid"
task_owner = {}      # "Task/uuid" -> "Occupation/uuid"
for b in blocks(p(TTL_DIR, "Occupation.ttl")):
    self_iri = subject(b)
    if not self_iri or not self_iri.startswith("Occupation/"):
        continue
    soc = _soc_re.search(b)
    if not soc:
        continue
    title = _title_re.search(b)
    desc = _desc_re.search(b)
    rec = {"soc": soc.group(1),
           "title": unescape(title.group(1)) if title else "",
           "desc": unescape(desc.group(1)) if desc else "",
           "tasks": set(), "related": []}
    for ruuid in _rating_prefix_re.findall(b):
        rating_owner[ruuid] = self_iri
    for tuuid in _task_re.findall(b):
        rec["tasks"].add(tuuid)
        task_owner[tuuid] = self_iri
    seen = set()
    for ouuid in _occ_re.findall(b):
        if ouuid != self_iri and ouuid not in seen:
            seen.add(ouuid)
            rec["related"].append(ouuid)
    occ[self_iri] = rec
print(f"[occ  ] {len(occ)} occupations; {len(rating_owner)} rating links; {len(task_owner)} task links")

# accumulators: occ_iri -> list[(elementLocal, value:float)]
acc = {k: {} for k in ("skill", "knowledge", "ability", "workActivity",
                       "workStyle", "interest", "workContext")}
occ_jobzone = {}     # occ_iri -> "JobZone/uuid"


def stream_ratings(filename, bucket, scale_local, label):
    """Stream a rating file; keep ratings on <scale_local>, not suppressed/notRelevant.
    Every drop path is counted by reason so genuine data loss is distinguishable from
    the (large, expected) scale-filter drop; a non-empty file that keeps 0 is fatal."""
    kept = seen = 0
    d_noowner = d_scale = d_suppress = d_notrel = d_badfields = 0
    store = acc[bucket]
    for b in blocks(p(TTL_DIR, filename)):
        seen += 1
        iris = _iri_re.findall(b)
        if not iris:
            d_badfields += 1
            continue
        owner = rating_owner.get(iris[0])
        if owner is None:
            d_noowner += 1
            continue
        scale_l = next((i for i in iris if i.startswith("Scale/")), None)
        if scale_l != scale_local:
            d_scale += 1
            continue
        sup = _suppress_re.search(b)
        if sup and sup.group(1) == "true":
            d_suppress += 1
            continue
        nr = _notrel_re.search(b)
        if nr and nr.group(1) == "true":
            d_notrel += 1
            continue
        dv = _dv_re.search(b)
        el = next((i for i in iris if i.startswith("Element/")), None)
        if not dv or not el:
            d_badfields += 1
            continue
        try:
            val = float(dv.group(1))
        except ValueError:
            d_badfields += 1
            continue
        store.setdefault(owner, []).append((el, val))
        kept += 1
    print(f"[rate ] {label:<16} seen={seen:>7} kept={kept:>6} drop(scale={d_scale} "
          f"noOwner={d_noowner} suppress={d_suppress} notRel={d_notrel} badFields={d_badfields})")
    if seen and kept == 0:
        sys.exit(f"FATAL: {filename} kept 0 ratings on scale {scale_local} — scale id or "
                 f"filter regression? (seen={seen})")
    return kept


stream_ratings("EssentialSkillsRating.ttl", "skill", SCALE_IM, "skills(IM)")
stream_ratings("KnowledgeRating.ttl", "knowledge", SCALE_IM, "knowledge(IM)")
stream_ratings("AbilitiesRating.ttl", "ability", SCALE_IM, "abilities(IM)")
stream_ratings("WorkActivitiesRating.ttl", "workActivity", SCALE_IM, "workActs(IM)")
stream_ratings("WorkStylesRating.ttl", "workStyle", SCALE_DR, "workStyles(DR)")
stream_ratings("CareerInterestTypesRating.ttl", "interest", SCALE_OI, "interests(OI)")
stream_ratings("WorkContextRating.ttl", "workContext", SCALE_CX, "workContext(CX)")

# Job zone rating -> job zone resource
for b in blocks(p(TTL_DIR, "JobZoneRating.ttl")):
    subj = subject(b)
    owner = rating_owner.get(subj)
    if owner is None:
        continue
    jz = next((i for i in _iri_re.findall(b) if i.startswith("JobZone/")), None)
    if jz:
        occ_jobzone[owner] = jz
print(f"[zone ] {len(occ_jobzone)} occupations have a job zone")

# Tasks: local "Task/uuid" -> (text, taskType), only for tasks owned by an occupation
task_info = {}
for b in blocks(p(TTL_DIR, "Task.ttl")):
    s = subject(b)
    if s not in task_owner:
        continue
    tt = _tasktype_re.search(b)
    txt = _task_text_re.search(b)
    task_info[s] = (unescape(txt.group(1)) if txt else "", tt.group(1) if tt else "")
print(f"[task ] {len(task_info)} task records resolved")

# ---------------------------------------------------------------------------
# Phase 2 - build the curated graph
# ---------------------------------------------------------------------------
BUCKET_PRED = {
    "skill":        ("importantSkill",        "SkillImportance",        "importance",        CC.importance),
    "knowledge":    ("importantKnowledge",    "KnowledgeImportance",    "importance",        CC.importance),
    "ability":      ("importantAbility",      "AbilityImportance",      "importance",        CC.importance),
    "workActivity": ("keyWorkActivity",       "WorkActivityImportance", "importance",        CC.importance),
    "workStyle":    ("distinctiveWorkStyle",  "WorkStyleDistinctiveness","distinctivenessRank", CC.distinctivenessRank),
    "interest":     ("occupationalInterest",  "OccupationalInterest",   "interestLevel",     CC.interestLevel),
    "workContext":  ("workContextFeature",    "WorkContextFeature",     "contextLevel",      CC.contextLevel),
}

g = Graph()
g.bind("cc", CC); g.bind("onet", ONET); g.bind("res", RES)
g.bind("ccid", ID); g.bind("dcterms", DCTERMS); g.bind("rdfs", RDFS)

emitted_elems = set()


def emit_element(el_local):
    if el_local in emitted_elems:
        return
    emitted_elems.add(el_local)
    eid, ename = elem.get(el_local, ("", ""))
    e = URIRef(RES + el_local)
    g.add((e, RDF.type, ONET.Element))
    if ename:
        g.add((e, ONET.elementName, Literal(ename)))
    if eid:
        g.add((e, ONET.elementID, Literal(eid)))


json_records = []
n_facts = 0
emitted_tasks = set()

for occ_iri, rec in occ.items():
    o = URIRef(RES + occ_iri)
    occ_uuid = occ_iri.split("/", 1)[1]
    g.add((o, RDF.type, ONET.Occupation))
    g.add((o, ONET.onetSOCCode, Literal(rec["soc"])))
    if rec["title"]:
        g.add((o, ONET.title, Literal(rec["title"])))
    if rec["desc"]:
        g.add((o, ONET.description, Literal(rec["desc"])))

    jrec = {"onetSOCCode": rec["soc"], "title": rec["title"], "description": rec["desc"],
            "onetOccupationIRI": str(o)}

    # job zone
    jz_local = occ_jobzone.get(occ_iri)
    if jz_local:
        num, nm = jobzone.get(jz_local, (None, ""))
        if num is not None:
            g.add((o, CC.jobZone, Literal(num, datatype=XSD.integer)))
            jrec["jobZone"] = num
        if nm:
            g.add((o, CC.jobZoneName, Literal(nm)))
            jrec["jobZoneName"] = nm

    # flattened importance/level facts
    for bucket, (pred_name, cls_name, val_name, val_pred) in BUCKET_PRED.items():
        items = acc[bucket].get(occ_iri, [])
        items.sort(key=lambda t: t[1], reverse=True)
        keep_n = len(items) if bucket == "interest" else TOP.get(bucket, 6)
        kept = items[:keep_n]
        jlist = []
        for el_local, val in kept:
            emit_element(el_local)
            eid, ename = elem.get(el_local, ("", ""))
            fact = URIRef(ID + f"{bucket}/{occ_uuid}/{el_local.split('/',1)[1]}")
            g.add((o, CC[pred_name], fact))
            g.add((fact, RDF.type, CC[cls_name]))
            g.add((fact, CC.element, URIRef(RES + el_local)))
            if ename:
                g.add((fact, RDFS.label, Literal(ename)))
            g.add((fact, val_pred, Literal(round(val, 2), datatype=XSD.decimal)))
            jlist.append({"element": ename, "elementID": eid, val_name: round(val, 2)})
            n_facts += 1
        jrec[pred_name] = jlist

    # core tasks
    core = []
    for t_local in rec["tasks"]:
        txt, ttype = task_info.get(t_local, ("", ""))
        if ttype == "Core" and txt:
            core.append((t_local, txt))
    core = core[:TOP["coreTask"]]
    jtasks = []
    for t_local, txt in core:
        t = URIRef(RES + t_local)
        if t_local not in emitted_tasks:
            emitted_tasks.add(t_local)
            g.add((t, RDF.type, ONET.Task))
            g.add((t, ONET.task, Literal(txt)))
            g.add((t, ONET.taskType, Literal("Core")))
        g.add((o, CC.coreTask, t))
        jtasks.append(txt)
    jrec["coreTask"] = jtasks

    # related occupations (native IRIs; titles resolved from the graph itself)
    jrel = []
    for rel_local in rec["related"][:TOP["related"]]:
        r = URIRef(RES + rel_local)
        g.add((o, CC.relatedOccupation, r))
        rsoc = occ.get(rel_local, {}).get("soc", "")
        rtitle = occ.get(rel_local, {}).get("title", "")
        jrel.append({"onetSOCCode": rsoc, "title": rtitle})
    jrec["relatedOccupation"] = jrel

    json_records.append(jrec)

print(f"[build] {len(g)} triples, {n_facts} flattened facts, "
      f"{len(emitted_elems)} elements, {len(emitted_tasks)} core tasks emitted")

# ---------------------------------------------------------------------------
# Serialize ABox + JSON
# ---------------------------------------------------------------------------
out_data = p(OUT_ROOT, "data", "onet")
out_ont = p(OUT_ROOT, "ontology")
os.makedirs(out_data, exist_ok=True)
os.makedirs(out_ont, exist_ok=True)

ttl_path = p(out_data, "onet-occupations-31_0.ttl")
g.serialize(ttl_path, format="turtle")
print(f"[ttl  ] {ttl_path}  ({len(g)} triples)")

json_path = p(out_data, "onet-occupations-31_0.json")
with open(json_path, "w", encoding="utf-8") as f:
    json.dump({"release": RELEASE, "releaseDate": RELEASE_DATE, "source": "USDOL/ETA O*NET",
               "license": "CC BY 4.0", "occupationCount": len(json_records),
               "note": "Curated projection: salient cited facts only; survey psychometrics dropped.",
               "records": json_records}, f, indent=2, ensure_ascii=False)
print(f"[json ] {json_path}  ({len(json_records)} occupations)")

# ---------------------------------------------------------------------------
# Ontology (TBox)
# ---------------------------------------------------------------------------
o = Graph()
o.bind("cc", CC); o.bind("onet", ONET); o.bind("owl", OWL)
o.bind("dcterms", DCTERMS); o.bind("rdfs", RDFS)
ont = URIRef(str(CC).rstrip("#"))
o.add((ont, RDF.type, OWL.Ontology))
o.add((ont, RDFS.label, Literal("O*NET curated career-coaching projection ontology")))
o.add((ont, DCTERMS.description, Literal(
    "A compact OWL projection of the O*NET 31.0 occupation database for closed-RAG "
    "career coaching. Flattens O*NET's reified ratings to top-N salient facts "
    "(Importance for skills/knowledge/abilities/work activities; Distinctiveness Rank "
    "for work styles; Occupational Interests for RIASEC; Context for work context) and "
    "drops survey psychometrics. Occupation, Element and Task use O*NET's native IRIs so "
    "this graph joins the OEWS wage graph.")))
o.add((ont, DCTERMS.source, Literal(f"USDOL/ETA {RELEASE} ({RELEASE_DATE})")))
o.add((ont, DCTERMS.license, URIRef("https://creativecommons.org/licenses/by/4.0/")))

OCC = ONET.Occupation
for cls, lbl, cmt in [
    (CC.SkillImportance, "Skill Importance", "A skill and its O*NET Importance (scale IM, 1-5) for an occupation."),
    (CC.KnowledgeImportance, "Knowledge Importance", "A knowledge area and its O*NET Importance (scale IM, 1-5)."),
    (CC.AbilityImportance, "Ability Importance", "An ability and its O*NET Importance (scale IM, 1-5)."),
    (CC.WorkActivityImportance, "Work Activity Importance", "A work activity and its O*NET Importance (scale IM, 1-5)."),
    (CC.WorkStyleDistinctiveness, "Work Style Distinctiveness", "A work style and its O*NET Distinctiveness Rank (scale DR, 0-10)."),
    (CC.OccupationalInterest, "Occupational Interest", "A RIASEC interest type and its O*NET Occupational Interest level (scale OI, 1-7)."),
    (CC.WorkContextFeature, "Work Context Feature", "A work-context element and its O*NET Context value (scale CX, 1-5)."),
]:
    o.add((cls, RDF.type, OWL.Class))
    o.add((cls, RDFS.label, Literal(lbl)))
    o.add((cls, RDFS.comment, Literal(cmt)))

OBJ_PROPS = {
    "importantSkill": ("important skill", CC.SkillImportance),
    "importantKnowledge": ("important knowledge", CC.KnowledgeImportance),
    "importantAbility": ("important ability", CC.AbilityImportance),
    "keyWorkActivity": ("key work activity", CC.WorkActivityImportance),
    "distinctiveWorkStyle": ("distinctive work style", CC.WorkStyleDistinctiveness),
    "occupationalInterest": ("occupational interest", CC.OccupationalInterest),
    "workContextFeature": ("work context feature", CC.WorkContextFeature),
    "coreTask": ("core task", ONET.Task),
    "relatedOccupation": ("related occupation", ONET.Occupation),
    "element": ("O*NET element", ONET.Element),
}
for name, (lbl, rng) in OBJ_PROPS.items():
    pr = CC[name]
    o.add((pr, RDF.type, OWL.ObjectProperty))
    o.add((pr, RDFS.label, Literal(lbl)))
    if name not in ("coreTask", "relatedOccupation", "element"):
        o.add((pr, RDFS.domain, OCC))
    o.add((pr, RDFS.range, rng))

for name, (lbl, rng) in {
    "importance": ("O*NET Importance (scale IM, 1-5)", XSD.decimal),
    "distinctivenessRank": ("O*NET Distinctiveness Rank (scale DR, 0-10)", XSD.decimal),
    "interestLevel": ("O*NET Occupational Interest (scale OI, 1-7)", XSD.decimal),
    "contextLevel": ("O*NET Context value (scale CX, 1-5)", XSD.decimal),
    "jobZone": ("O*NET Job Zone (preparation level 1-5)", XSD.integer),
    "jobZoneName": ("O*NET Job Zone label", XSD.string),
}.items():
    pr = CC[name]
    o.add((pr, RDF.type, OWL.DatatypeProperty))
    o.add((pr, RDFS.label, Literal(lbl)))
    o.add((pr, RDFS.range, rng))

ont_path = p(out_ont, "onet.ttl")
o.serialize(ont_path, format="turtle")
print(f"[ont  ] {ont_path}  ({len(o)} triples)")

# ---------------------------------------------------------------------------
# Validate: re-parse outputs
# ---------------------------------------------------------------------------
for path in (ttl_path, ont_path):
    g2 = Graph(); g2.parse(path, format="turtle")
    print(f"[valid] {os.path.basename(path)} re-parsed OK -> {len(g2)} triples")

print("\n==== SUMMARY ====")
print(f"occupations            : {len(occ)}")
print(f"flattened facts        : {n_facts}")
print(f"elements referenced    : {len(emitted_elems)}")
print(f"core tasks emitted     : {len(emitted_tasks)}")
print(f"data triples (ABox)    : {len(g)}")
print(f"ontology triples (TBox): {len(o)}")
