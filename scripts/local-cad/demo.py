"""Exercise a local OCP model, native WebCAD feature and editable script in a blank page."""
import argparse
import math

import build123d as bd
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps

from webcad import Workspace, WebCADError


BORE = """defineWorkbench({
  apiVersion: 1, title: '可调右孔',
  fields(v, ui) {
    return [ui.body('stock',{label:'来源'}), ui.number('diameter',{label:'孔径 (mm)',min:1,max:6,default:3})];
  },
  build(v, cad) {
    const drill=cad.model('cylinder',{center:[8,0,-1],direction:[0,0,1],radius:v.diameter/2,height:5});
    const piece=cad.model('cut',{},[cad.input(v.stock),drill]);
    cad.output({key:'plate',name:'双孔连接片',shape:piece,replaceInputs:[v.stock]});
  }
});"""


def plate(length):
    shape = bd.Box(length, 14, 3, align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN))
    return bd.fillet(shape.edges().filter_by(bd.Axis.Z), radius=5)


def demo(w):
    state = w.state()
    if state["features"] or state["bodies"] or not state["ready"]:
        raise RuntimeError("This example needs a blank, ready WebCAD document")
    first = w.show(plate(24), "连接片", revision=state["context"]["revision"])
    stock = plate(30)
    source = w.show(stock, replace=first)
    assert source["id"] == first["id"] and source["rendered"]
    try:
        w.show(stock, replace=first)
    except WebCADError as error:
        assert error.code == "REVISION_CONFLICT"
    else:
        raise AssertionError("A stale revision was accepted")
    w.read("getTool", id="hole")
    batch = w.add("hole", dict(radius=2, depth=5, x=-8, y=0, z=-1, axis="Z", direction=1),
                  refs=[source["id"]], revision=source["revision"])
    if batch["status"] != "completed":
        raise RuntimeError(batch)
    drilled = batch["results"][0]["result"]
    try:
        w.show(stock, replace=source["id"], revision=drilled["revisionAfter"])
    except WebCADError as error:
        assert error.code == "UNSAFE_LEGACY_REFERENCE"
    else:
        raise AssertionError("A dependent import was overwritten")
    draft = w.workbench("putScript", source=BORE, revision=drilled["revisionAfter"])
    wb = draft["workbenchId"]
    params = dict(stock=drilled["createdBodyIds"][0], diameter=3)
    edit = w.workbench("setParameters", workbenchId=wb, parameters=params,
                       revision=draft["context"]["revision"])
    preview = w.workbench("preview", workbenchId=wb, revision=edit["context"]["revision"])
    expected = stock.volume - math.pi * (2**2 + 1.5**2) * 3
    if abs(preview["outputs"][0]["volume"] - expected) > 1e-6:
        raise RuntimeError("Unexpected volume, leaving the preview uncommitted")
    applied = w.workbench("apply", workbenchId=wb, runId=preview["runId"],
                          revision=preview["context"]["revision"],
                          expectedSourceHash=preview["sourceHash"],
                          expectedParameterHash=preview["parameterHash"])
    body = applied["createdBodyIds"][0]
    revision = applied["context"]["revision"]
    assert w.read("workbench.read", workbenchId=wb)["committedParameters"] == params
    assert w.read("surfaceAnalysis", bodyId=body, mode="edgeAudit")["strictValid"]
    returned = w.pull_shape(body, revision=revision)
    assert BRepCheck_Analyzer(returned, True, False, True).IsValid()
    props = GProp_GProps()
    BRepGProp.VolumeProperties_s(returned, props)
    assert abs(props.Mass() - expected) < 1e-6
    print(f"WebCAD revision {revision}, volume {props.Mass():.6f} mm3, workbench {wb}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("space", help="Existing ego task space name or ID")
    parser.add_argument("page", help="Blank WebCAD page label")
    args = parser.parse_args()
    demo(Workspace(args.space, args.page))
