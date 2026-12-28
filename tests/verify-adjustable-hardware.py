"""Verify exported hardware against independent dimensions. Requires cadquery-ocp."""
import json
import math
import sys
from pathlib import Path

from OCP.BOPAlgo import BOPAlgo_ArgumentAnalyzer
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.Bnd import Bnd_Box
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.IFSelect import IFSelect_RetDone
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_FACE, TopAbs_SHELL, TopAbs_SOLID
from OCP.TopExp import TopExp
from OCP.TopTools import TopTools_IndexedMapOfShape
from OCP.TopoDS import TopoDS
from OCP.gp import gp_Dir, gp_Lin, gp_Pnt

pi, cos, sin = math.pi, math.cos, math.sin

# Explicit drawing targets, independent of the JS plan and receipt dimensions.
TARGETS = [
    [(50,30,5,4,5),(60,30,5,4,5),(50,30,5,5,6)],
    [(24,16,10,16,4),(24,20,10,16,4),(24,16,10,18,5)],
    [(50,6,16,36,6,4),(50,6,16,36,8,4),(60,6,16,44,6,4)],
    [(42,26,3,5,18,6),(42,26,3,5,22,6),(42,26,3,4,18,8)],
    [(60,40,18,2,3,6),(60,40,18,2.5,3,6),(60,40,18,2,4,8)],
    [(12,3),(15,3),(12,2.5)],
    [(10,2,4),(12,2,4),(10,2.5,5)],
]


def inspect(file, task, variant):
    reader = STEPControl_Reader()
    if reader.ReadFile(str(file)) != IFSelect_RetDone or not reader.TransferRoots():
        raise ValueError(f"Cannot read {file}")
    shape = reader.OneShape()

    def shapes(kind):
        index = TopTools_IndexedMapOfShape()
        TopExp.MapShapes_s(shape, kind, index)
        return [index.FindKey(i+1) for i in range(index.Extent())]

    checks = {}
    shells = shapes(TopAbs_SHELL)
    checks["singleClosedValid"] = {
        "actual": [len(shapes(TopAbs_SOLID)), len(shells), BRepCheck_Analyzer(shape).IsValid()],
        "pass": len(shapes(TopAbs_SOLID)) == 1 and bool(shells)
        and all(BRep_Tool.IsClosed_s(s) for s in shells) and BRepCheck_Analyzer(shape).IsValid(),
    }
    analyzer = BOPAlgo_ArgumentAnalyzer()
    analyzer.SetRunParallel(False)
    analyzer.SetShape1(shape)
    analyzer.SelfInterMode = True
    analyzer.Perform()
    checks["selfIntersection"] = {"pass": not analyzer.HasErrors() and not analyzer.HasFaulty()}
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape, box, False, False)
    bounds = box.Get()
    size = [bounds[i+3]-bounds[i] for i in range(3)]

    def compare(name, actual, target, tol=.05, at=None):
        error = max((abs(a-b) for a,b in zip(actual,target)), default=0)
        checks[name] = {"actual":actual,"expected":target,"maxError":error,"tolerance":tol,
                        "at":at,"pass":len(actual)==len(target) and error <= tol}

    cylinders = []
    for face in shapes(TopAbs_FACE):
        s = BRepAdaptor_Surface(TopoDS.Face_s(face))
        if s.GetType() == GeomAbs_Cylinder:
            c = s.Cylinder()
            if abs(c.Axis().Direction().Z()) > .999999:
                cylinders.append([c.Location().X(),c.Location().Y(),c.Radius()])

    def cylinder_pattern(target):
        # Match one actual surface to each outline, bore or slot-end target.
        unused = cylinders.copy()
        for i,(x,y,radius) in enumerate(target):
            actual = min(unused,key=lambda c:math.dist(c,[x,y,radius])) if unused else []
            if actual:
                unused.remove(actual)
            measured = [actual[0],actual[1],2*actual[2]] if actual else []
            compare(f"verticalCylinder{i}",measured,[x,y,2*radius])

    probe = IntCurvesFace_ShapeIntersector()
    probe.Load(shape, 1e-8)

    def hits(point,direction,limit=100):
        probe.Perform(gp_Lin(gp_Pnt(*point),gp_Dir(*direction)),-limit,limit)
        coords = sorted(probe.WParameter(i+1) for i in range(probe.NbPnt()))
        return [t for i,t in enumerate(coords) if not i or t-coords[i-1]>1e-5]

    def z(name,x,y,target):
        compare(name,hits((x,y,0),(0,0,1)),target,at=[x,y])

    dims = TARGETS[task-1][variant]
    if task == 1:
        w,d,h,diameter,m = dims
        holes = [(x,y,diameter/2) for x in (m,w-m) for y in (m,d-m)]
        compare("size",size,[w,d,h])
        cylinder_pattern(holes)
        for i,(x,y,r) in enumerate(holes):
            z(f"through{i}",x,y,[])
            z(f"material{i}",x+r+.051,y,[0,h])
    elif task == 2:
        outer,h,bore,counter,depth = dims
        compare("size",size,[outer,outer,h])
        cylinder_pattern([(0,0,d/2) for d in (outer,bore,counter)])
        z("through",0,0,[])
        z("counterboreShoulder",(bore+counter)/4,0,[0,h-depth])
        z("rim",(counter+outer)/4,0,[0,h])
    elif task == 3:
        outer,h,bore,pcd,n,diameter = dims
        holes = [(pcd/2*cos(2*pi*i/n),pcd/2*sin(2*pi*i/n),diameter/2) for i in range(n)]
        compare("size",size,[outer,outer,h])
        cylinder_pattern([(0,0,outer/2),(0,0,bore/2)]+holes)
        for i,(x,y,_) in enumerate(holes+[(0,0,bore/2)]):
            z(f"through{i}",x,y,[])
    elif task == 4:
        w,d,h,r,l,sw = dims
        x,y = w/2,d/2
        compare("size",size,[w,d,h])
        cylinder_pattern([(a,b,r) for a in (r,w-r) for b in (r,d-r)]
                         +[(x+s*(l-sw)/2,y,sw/2) for s in (-1,1)])
        compare("slotEnds",hits((x,y,h/2),(1,0,0)),[-w/2,-l/2,l/2,w/2],at=[x,y,h/2])
        compare("slotWidth",hits((x,y,h/2),(0,1,0)),[-d/2,-sw/2,sw/2,d/2],at=[x,y,h/2])
        z("slotThrough",x,y,[])
    elif task == 5:
        w,d,h,wall,bottom,diameter = dims
        x,y = w/2,d/2
        compare("size",size,[w,d,h])
        cylinder_pattern([(x,y,diameter/2)])
        compare("wallsX",hits((x,y,h-.5),(1,0,0)),[-x,-x+wall,x-wall,x],at=[x,y,h-.5])
        compare("wallsY",hits((x,y,h-.5),(0,1,0)),[-y,-y+wall,y-wall,y],at=[x,y,h-.5])
        z("bottomThickness",x+diameter/2+.1,y,[0,bottom])
        z("drainThrough",x,y,[])
    elif task == 6:
        radius,diameter = dims
        stations = [(x,0,0,1) for x in (-radius*2/3,0,radius*2/3)]
        stations += [(radius*cos(a),radius*sin(a),cos(a),sin(a)) for a in (pi/6,pi/4,pi/2,3*pi/4,5*pi/6)]
        for i,(x,y,dx,dy) in enumerate(stations):
            for j,direction in enumerate(((0,0,1),(dx,dy,0))):
                compare(f"section{i}.{j}",hits((x,y,0),direction,diameter*.8),
                        [-diameter/2,diameter/2],.02,[x,y])
        z("opening",0,radius/2,[])
    else:
        radius,dmin,dmax = dims
        n = 128 if variant==0 else 32
        for i in range(n):
            a = 2*pi*i/n
            expected = (dmin+dmax-(dmax-dmin)*cos(a))/2
            center = (radius*cos(a),radius*sin(a),0)
            for j in range(4):
                b = pi*j/4
                pos = hits(center,(cos(a)*cos(b),sin(a)*cos(b),sin(b)),dmax*.8)
                diameter = [pos[1]-pos[0]] if len(pos)==2 else []
                compare(f"diameter{i}.{j}",diameter,[expected],.02,[*center,i*360/n,j*45])
                compare(f"center{i}.{j}",pos,[-expected/2,expected/2],.02,center)
        z("opening",0,0,[])
        def measured(i):
            entry = checks[f"diameter{i}.2"]["actual"]
            return entry[0] if entry else math.nan
        checks["growsOnBothSides"] = {"pass":all(measured(i+1)>measured(i) and
            measured((-i-1)%n)>measured((-i)%n) for i in range(n//2))}
    return {"pass":all(c["pass"] for c in checks.values()),"checks":checks}


def main():
    folder = Path(sys.argv[1])
    cases = [(f"task{i}"+(f"-v{v}" if v else ""),i,v,True) for i in range(1,8) for v in range(3)]
    cases += [(f"task{i}-restored",i,0,True) for i in range(1,8)]
    cases += [(f"task{i}-edited",i,1,True) for i in range(1,8)]
    cases.append(("constant-ring",7,0,False))
    report = {}
    for name,task,v,expected in cases:
        result = inspect(folder/f"{name}.step",task,v)
        report[name] = result | {"expectedPass":expected}
        if not expected:
            assert result["checks"]["singleClosedValid"]["pass"], "Control must itself be a valid closed solid"
            assert not result["checks"]["diameter64.2"]["pass"], "Control must fail the maximum diameter probe"
        print(name, "PASS" if result["pass"] else "FAIL",
              [check for check,v in result["checks"].items() if not v["pass"]][:10],flush=True)
    Path(sys.argv[2]).write_text(json.dumps(report,indent=2),encoding="utf-8")
    return int(any(r["pass"]!=r["expectedPass"] for r in report.values()))


if __name__ == "__main__":
    sys.exit(main())
