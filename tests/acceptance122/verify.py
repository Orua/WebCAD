import argparse
import hashlib
import json
import math
from itertools import combinations
from pathlib import Path

import trimesh
from OCP.Bnd import Bnd_Box
from OCP.BOPAlgo import BOPAlgo_ArgumentAnalyzer
from OCP.BRep import BRep_Tool
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_SOLID, TopAbs_VERTEX
from OCP.TopExp import TopExp
from OCP.TopoDS import TopoDS
from OCP.TopTools import TopTools_IndexedMapOfShape


def members(shape, t):
    m = TopTools_IndexedMapOfShape()
    TopExp.MapShapes_s(shape, t, m)
    return [m.FindKey(i + 1) for i in range(m.Extent())]


def measurePart(shape, method):
    prop = GProp_GProps()
    method(shape, prop)
    return prop.Mass()


def contact(k, s):
    # Adjacent STEP members may carry distinct vertices on the cut or edge.
    # Verify no positive overlap between members and no defect on each member.
    mode = {
        "faceBoundary": TopAbs_EDGE,
        "planeSection": TopAbs_EDGE,
        "splitCurve": TopAbs_EDGE,
        "splitSurface": TopAbs_FACE,
        "split": TopAbs_SOLID,
    }[k]
    children = members(s, mode)
    assert len(children) == (4 if k in ["faceBoundary", "planeSection"] else 2)
    for child in children:
        assert BRepCheck_Analyzer(child, True).IsValid()
        a = BOPAlgo_ArgumentAnalyzer()
        a.SetShape1(child)
        a.SelfInterMode = True
        a.Perform()
        assert not a.HasErrors() and not a.HasFaulty()
    common = []
    for x, y in combinations(children, 2):
        c = BRepAlgoAPI_Common(x, y)
        assert c.IsDone()
        dist = BRepExtrema_DistShapeShape(x, y)
        assert dist.IsDone()
        common.append([len(members(c.Shape(), mode)), dist.Value()])
    assert all(n == 0 for n, d in common)
    details = {
        "members": len(children),
        "commonSameDimension": 0,
        "pairDistances": [d for n, d in common],
    }
    if mode == TopAbs_EDGE:
        pts = [
            BRep_Tool.Pnt_s(TopoDS.Vertex_s(v))
            for x in children
            for v in members(x, TopAbs_VERTEX)
        ]
        counts = [sum(p.Distance(t) < 1e-6 for t in pts) for p in pts]
        assert sorted(counts) == ([1, 1, 2, 2] if k == "splitCurve" else [2] * 8)
        lengths = [measurePart(x, BRepGProp.LinearProperties_s) for x in children]
        assert all(
            abs(x - y) < 1e-6
            for x, y in zip(
                sorted(lengths),
                {
                    "faceBoundary": [10, 10, 30, 30],
                    "planeSection": [30, 30, 40, 40],
                    "splitCurve": [5, 5],
                }[k],
            )
        )
        details["lengths"] = lengths
    else:
        assert common[0][1] < 1e-6
        childType = TopAbs_FACE if mode == TopAbs_SOLID else TopAbs_EDGE
        metric = (
            BRepGProp.SurfaceProperties_s
            if mode == TopAbs_SOLID
            else BRepGProp.LinearProperties_s
        )
        shared = []
        for x in members(children[0], childType):
            for y in members(children[1], childType):
                c = BRepAlgoAPI_Common(x, y)
                assert c.IsDone()
                shared.extend(
                    measurePart(v, metric) for v in members(c.Shape(), childType)
                )
        assert len(shared) == 1 and shared[0] > 0
        details["shared"] = shared
        if k == "split":
            volumes = sorted(
                measurePart(part, BRepGProp.VolumeProperties_s) for part in children
            )
            assert (
                abs(shared[0] - 1200) < 1e-5
                and abs(volumes[0] - 1200) < 1e-5
                and abs(volumes[1] - 10800) < 1e-5
            )
            details["volumes"] = volumes
        else:
            assert (
                abs(
                    sum(
                        measurePart(part, BRepGProp.SurfaceProperties_s)
                        for part in children
                    )
                    - 100.33255981
                )
                < 1e-4
            )
            assert abs(shared[0] - math.hypot(10, 0.5)) < 1e-4
    return details


def step(f):
    r = STEPControl_Reader()
    assert r.ReadFile(str(f)) == IFSelect_RetDone and r.TransferRoots() > 0
    return measure_shape(r.OneShape(), f.stem)


def measure_shape(s, name):

    def count(t):
        m = TopTools_IndexedMapOfShape()
        TopExp.MapShapes_s(s, t, m)
        return m.Extent()

    def measure(fn, *a):
        prop = GProp_GProps()
        fn(s, prop, *a)
        return prop.Mass()

    b = Bnd_Box()
    BRepBndLib.AddOptimal_s(s, b, False, False)
    a = BOPAlgo_ArgumentAnalyzer()
    a.SetRunParallel(False)
    a.SetShape1(s)
    a.SelfInterMode = True
    a.Perform()
    touches = (
        contact(name, s)
        if name
        in ["faceBoundary", "planeSection", "splitCurve", "splitSurface", "split"]
        else None
    )
    result = {
        "verifiedContact": touches,
        "solids": count(TopAbs_SOLID),
        "faces": count(TopAbs_FACE),
        "edges": count(TopAbs_EDGE),
        "volume": measure(
            BRepGProp.VolumePropertiesGK_s, 1e-7, True, True, False, False, False
        )
        if count(TopAbs_SOLID)
        else 0,
        "area": measure(BRepGProp.SurfaceProperties_s),
        "length": measure(BRepGProp.LinearProperties_s),
        "bounds": list(b.Get()),
        "valid": BRepCheck_Analyzer(s, True).IsValid(),
        "errors": a.HasErrors(),
        "selfIntersections": a.GetCheckResult().Size(),
        "faults": [str(x.GetCheckStatus()) for x in a.GetCheckResult()][:4],
    }
    if name == "pathPattern":
        centers = []
        for solid in members(s, TopAbs_SOLID):
            props = GProp_GProps()
            BRepGProp.VolumeProperties_s(solid, props)
            centers.append(list(props.CentreOfMass().Coord()))
        result["centers"] = centers
    return result


def stl(f):
    m = trimesh.load(f, force="mesh")
    return {
        "triangles": len(m.faces),
        "area": m.area,
        "volume": m.volume,
        "bounds": m.bounds.flatten().tolist(),
        "valid": bool(m.is_volume and m.is_watertight and m.is_winding_consistent),
        "components": m.body_count,
    }


def matches_shape(k, b):
    curves = {
        "blendCurve",
        "curveOnSurface",
        "extendCurve",
        "faceBoundary",
        "helix",
        "isoCurve",
        "joinCurves",
        "mixedCurve",
        "planeSection",
        "projectCurveOnFace",
        "reflectLines",
        "spatialSpline",
        "splitCurve",
        "waterlines",
        "wrapCurveOnFace",
    }
    surfaces = {
        "extractFaces",
        "extractShell",
        "fittedSurface",
        "flattenFace",
        "gordonSurface",
        "joinSurfaces",
        "networkSurface",
        "offsetSurface",
        "patchOpening",
        "profileConstraints",
        "profileOffset",
        "profileRepair",
        "rotationSweep",
        "sketchProfile",
        "slopeContinue",
        "splitSurface",
        "surfaceBridge",
        "surfaceSculpt",
        "surfaceTrim",
        "variableBridge",
    }
    if k in curves:
        return not b["solids"] and not b["faces"] and b["edges"] > 0
    if k in surfaces:
        return not b["solids"] and b["faces"] == {
            "patchOpening": 4,
            "extractShell": 6,
            "splitSurface": 2,
        }.get(k, 1)
    if k in [
        "meshBoolean",
        "meshReliefEdit",
        "meshReliefPlate",
        "meshHeightfieldRelief",
    ]:
        return b["kind"] == "rawMesh" and b["triangles"] > 0 and b["volume"] > 0
    return (
        b["solids"]
        == {"group": 2, "split": 2, "linearPattern": 3, "circularPattern": 3, "pathPattern": 5}.get(k, 1)
        and b["volume"] > 0
    )


def design_checks(k, info, v):
    # Expectations are derived from the fixture dimensions in cases.mjs.
    pi = math.pi
    volume = {
        "box": 50 * 30 * 3,
        "import": 50 * 30 * 3,
        "ellipsoid": 4 * pi * 2 * 3 * 4 / 3,
        "coil": pi * 0.7**2 * 4 * math.hypot(20 * pi, 3),
        "cone": pi * 100 * 20 / 3,
        "cylinder": 2000 * pi,
        "sphere": 4 * pi * 1000 / 3,
        "torus": 2 * pi * 10 * pi * 4,
        "sweep": pi * 10,
        "cut": 12000 - 250 * pi,
        "groupedCut": 12000 - 250 * pi,
        "union": 12000 + 100 * pi,
        "intersect": 250 * pi,
        "group": 12000 + 350 * pi,
        "hole": 12000 - 20 * pi,
        "faceHole": 12000 - 40 * pi,
        "multiBoss": 12000 + 24 * pi,
        "multiHole": 12000 - 80 * pi,
        "profileLoft": 1000 * pi,
        "referenceLoft": 1000 * pi,
        "profileSweep": 1200 * pi,
        "profileRevolve": 2 * pi * 15 * pi * 100,
        "profileExtrude": 300 * pi,
        "referenceExtrude": 300 * pi,
        "faceExtrude": 42 * 30 * 10,
        "mirror": 192,
        "transform": 12000,
        "copy": 12000,
        "circularPattern": 576,
        "linearPattern": 576,
        "pathPattern": 5 * 8 * 6 * 4,
        "blendSolid": 8 * 6 * 14,
        "outerTurn": (25 * 9 + 9 * 5) * pi,
        "innerTurn": (350 - 20) * pi,
        "shell": 12000 - 39 * 28 * 8,
        "offsetSolid": 42 * 32 * 12,
        "split": 12000,
        "refineShape": 1000,
        "replaceSurfacePatch": 12000,
        "jsWorkbenchSolid": 112 * pi,
        "scultaPart": 20 * pi,
        "meshReconstruct": 20 * 16 * 6,
        "extractSolid": 12000,
    }
    area = {
        "sketchProfile": 100 * pi,
        "profileConstraints": 121 * pi,
        "profileRepair": 200,
        "extractShell": 3800,
        "extractFaces": 300,
        "offsetSurface": 300,
        "networkSurface": 100,
        "gordonSurface": 100,
        "patchOpening": 1200,
        "joinSurfaces": 700,
        "flattenFace": 10 * pi * 14,
    }
    checks = []
    for prop, expected in [("volume", volume), ("area", area)]:
        if k in expected:
            assert math.isclose(info[prop], expected[k], rel_tol=1e-5, abs_tol=1e-5), (
                k,
                prop,
                info[prop],
                expected[k],
            )
            checks.append({prop: expected[k]})
    if k in (
        "fillet",
        "autoRound",
        "boundedFillet",
        "chamfer",
        "smoothTransition",
        "round",
        "rounding",
        "roundEnd",
        "faceGroove",
        "holeWizard",
        "multiPocket",
        "thread",
        "tap",
        "projectedGroove",
        "logo",
        "curvedLogo",
        "meshReliefEdit",
        "reliefShoulder",
        "slot",
    ):
        assert info["volume"] < v["before"]["bodies"][0]["volume"] - 1e-7
        checks.append("removed material")
    if k in ("bumpSet", "rodJunction", "relief"):
        assert info["volume"] > v["before"]["bodies"][0]["volume"] + 1e-7
        checks.append("added material")
    if k == "refineShape":
        assert info["faces"] == 6 < v["before"]["bodies"][0]["faces"]
        checks.append("split faces removed")
    if k == "helix":
        assert math.isclose(info["length"], math.hypot(20 * pi, 3) * 4, rel_tol=1e-5)
        checks.append("helical arc length")
    if k == "surfaceFairing":
        assert (
            abs(info["volume"] - v["before"]["bodies"][0]["volume"]) > 1.0e-4
            and info["faces"] == 7
        )
        checks.append("adjustment applied")
    if k == "pathPattern":
        centers = info["centers"]
        expected = [(0, 0, 2), (12, 0, 2), (24, 0, 2), (24, 12, 2), (24, 24, 2)]
        assert len(centers) == len(expected)
        for point in expected:
            assert sum(math.dist(point, c) < 1e-5 for c in centers) == 1, (point, centers)
        checks.append({"centers": expected})
    if k in ["copy", "transform", "mirror", "rodJunction", "meshReliefEdit", "pathPattern"]:
        expect = {
            "copy": [-10, -15, 0, 30, 15, 10],
            "transform": [-10, -15, 0, 30, 15, 10],
            "mirror": [-16, -3, 0, -8, 3, 4],
            "rodJunction": [-25, -15, -2, 25, 15, 2],
            "meshReliefEdit": [-15, -10, -2, 15, 10, 0.8],
            "pathPattern": [-4, -3, 0, 28, 27, 4],
        }[k]
        assert max(abs(x - y) for x, y in zip(info["bounds"], expect)) < 1e-5
        checks.append({"bounds": expect})
    return checks


def check_result(root, k, v, reuse):
    assert v["stage"] == "done" and v["undoRedo"] and len(v["phases"]) > 0
    assert (root / "data" / (k + ".webcad")).stat().st_size > 0
    assert v["name"] == k and [v["id"], k] in v["output"]["features"]
    assert v["output"]["features"] == v["reopened"]["features"]
    if k == "remove":
        assert (
            v["before"]["bodies"]
            and v["output"]["bodies"] == v["reopened"]["bodies"] == []
        )
        return {"passed": True, "undoRedo": True}
    b = next(x for x in v["output"]["bodies"] if x["id"] == v["id"])
    assert matches_shape(k, b), b
    f = root / "step" / (k + "." + v["file"]["format"])
    sha = hashlib.sha256(f.read_bytes()).hexdigest()
    assert v["file"]["sha256"].endswith(sha) and f.stat().st_size == v["file"]["size"]
    target = root / "step" / (k + ".json")
    cached = (
        json.loads(target.read_text(encoding="utf8"))
        if reuse and target.exists()
        else {}
    )
    if cached.get("sha256") == sha and cached.get("passed"):
        info = cached
    else:
        info = stl(f) if f.suffix == ".stl" else step(f)
    bounds = v["exact"].get("bounds") or b["bounds"]
    dist = max(
        abs(x - y) for x, y in zip(info["bounds"], bounds["min"] + bounds["max"])
    )
    delta = (
        abs(info["volume"] - (b.get("volume") or 0))
        if b.get("solids") or "triangles" in info
        else 0
    )
    valid = bool(
        info["valid"]
        and not info.get("errors")
        and (not info.get("selfIntersections") or info.get("verifiedContact"))
        and info.get("solids", 0) == b["solids"]
        and (info.get("length", 1) > 0 or info["area"] > 0)
        and delta < max(1e-5, abs(info["volume"]) * 1e-5)
        and dist < 0.01
        and info.get("triangles") == b.get("triangles")
    )
    if not b["solids"] and "triangles" not in info:
        valid = valid and (
            info["area"] > 0 if b["faces"] else info["edges"] > 0 and info["length"] > 0
        )
    if "triangles" in info:
        valid = valid and info["components"] == 1
    info["designChecks"] = design_checks(k, info, v)
    info.update(sha256=sha, volumeDelta=delta, boundsDelta=dist, passed=valid)
    return info


def unique_fields(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate JSON key in matrix or fixture")
    return obj


def check_inventory(matrix, cases):
    ids = matrix["operationIds"]
    floor = Path(__file__).resolve().parents[2] / "contracts/accepted-capabilities.json"
    accepted = json.loads(floor.read_text(encoding="utf-8-sig"))["operations"]
    assert len(ids) == len(set(ids)), "Duplicate registry ID"
    assert set(accepted) <= set(ids), sorted(set(accepted) - set(ids))
    assert set(ids) == set(cases) == set(matrix["rows"]), "Incomplete or unexpected operation IDs"
    required = []
    for k in ids:
        assert k.isascii() and k.isalpha() and cases[k]["op"] == k
        required.append(k + ".webcad")
        if k != "remove":
            fmt = "stl" if k.startswith("mesh") and k != "meshReconstruct" else "step"
            assert matrix["rows"][k]["file"]["format"] == fmt, k
            required.append(k + "." + fmt)
    assert sorted(matrix["files"]) == sorted(required), "Incomplete or unexpected files"


def main():
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    parser = argparse.ArgumentParser()
    parser.add_argument("receipt", type=Path)
    parser.add_argument(
        "--reuse",
        action="store_true",
        help="Reuse a passing local OCCT reading with an identical file SHA-256",
    )
    args = parser.parse_args()
    root = args.receipt.parent
    matrix = json.loads(args.receipt.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_fields)
    cases = json.loads((root / "inputs.json").read_text(encoding="utf-8-sig"), object_pairs_hook=unique_fields)
    assert not matrix.get("error") and matrix["network"] == []
    check_inventory(matrix, cases)
    assert any("replicad_single" in p for p in matrix["workerAndPage"])
    results = {}
    for k, v in matrix["rows"].items():
        try:
            info = check_result(root, k, v, args.reuse)
        except (
            AssertionError,
            ValueError,
            KeyError,
            RuntimeError,
            IndexError,
            TypeError,
            StopIteration,
            OSError,
        ) as err:
            info = {"passed": False, "error": repr(err)}
        print(k, info["passed"], info.get("error", ""), flush=True)
        (root / "step" / (k + ".json")).write_text(
            json.dumps(info, indent=2), encoding="utf8"
        )
        results[k] = info["passed"]
    print("Passed", sum(results.values()), "of", len(results))
    if not all(results.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
