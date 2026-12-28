"""Independent geometry witnesses for the five upgrade STEP deliveries."""
import json
import math
import os
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path[:0] = [str(Path(__file__).parent / 'native'), str(Path(__file__).parent)]
import ocp_reader as native
from delivery_dimensions import box_dimensions, frame_dimensions
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Curve2d, BRepAdaptor_Surface
from OCP.BRepLProp import BRepLProp_SLProps
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
from OCP.BRepTools import BRepTools
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_SHELL, TopAbs_SOLID, TopAbs_WIRE
from OCP.TopTools import TopTools_IndexedDataMapOfShapeListOfShape
from OCP.gp import gp_Dir, gp_Lin, gp_Pnt


def read_step(path):
    reader = native.STEPControl_Reader()
    if reader.ReadFile(str(path)) != native.IFSelect_RetDone or not reader.TransferRoots():
        raise ValueError('STEP 无法读取')
    return reader.OneShape()


def shapes(shape, kind, cast):
    indexed = native.TopTools_IndexedMapOfShape()
    native.TopExp.MapShapes_s(shape, kind, indexed)
    return [cast(indexed.FindKey(i)) for i in range(1, indexed.Extent() + 1)]


def tuple3(point):
    return (point.X(), point.Y(), point.Z())


def faces(shape):
    return shapes(shape, TopAbs_FACE, native.TopoDS.Face_s)


def get_extent(shape):
    box = native.bounds(shape)
    return [box['max' + axis] - box['min' + axis] for axis in 'XYZ']


def vertical_probe(shape):
    intersector = IntCurvesFace_ShapeIntersector()
    intersector.Load(shape, 1e-8)

    def sample(x, y):
        intersector.Perform(gp_Lin(gp_Pnt(x, y, -100), gp_Dir(0, 0, 1)), 0, 200)
        return sorted(point.Z() for i in range(1, intersector.NbPnt() + 1) if (point := intersector.Pnt(i)))
    return sample


def seam_witness(shape, marker=None):
    adjacency = TopTools_IndexedDataMapOfShapeListOfShape()
    native.TopExp.MapShapesAndAncestors_s(shape, TopAbs_EDGE, TopAbs_FACE, adjacency)
    worst = None
    count = missing = 0
    max_gap = 0.0
    for index in range(1, adjacency.Extent() + 1):
        edge = native.TopoDS.Edge_s(adjacency.FindKey(index))
        adjacent = [native.TopoDS.Face_s(face) for face in adjacency.FindFromIndex(index)]
        if BRep_Tool.Degenerated_s(edge) or len(adjacent) != 2 or adjacent[0].IsSame(adjacent[1]):
            raise ValueError('月亮接缝出现退化、单边或自缝')
        surfaces = [BRepAdaptor_Surface(face) for face in adjacent]
        pc = [BRepAdaptor_Curve2d(edge, face) for face in adjacent]
        edge_curve = BRepAdaptor_Curve(edge)
        for station in range(1, 52):
            # Avoid vertex ambiguity while independently covering the full edge.
            fraction = station / 52
            uvs = [curve.Value(curve.FirstParameter() + fraction * (curve.LastParameter() - curve.FirstParameter())) for curve in pc]
            props = [BRepLProp_SLProps(surface, uv.X(), uv.Y(), 1, 1e-9) for surface, uv in zip(surfaces, uvs)]
            if not all(item.IsNormalDefined() for item in props):
                missing += 1
                continue
            point = edge_curve.Value(edge_curve.FirstParameter() + fraction * (edge_curve.LastParameter() - edge_curve.FirstParameter()))
            gap = max(point.Distance(item.Value()) for item in props)
            angle = math.degrees(math.acos(min(1, abs(props[0].Normal().Dot(props[1].Normal())))))
            max_gap = max(max_gap, gap)
            count += 1
            if worst is None or angle > worst['angleDeg']:
                worst = {'angleDeg':angle, 'pointMm':tuple3(point), 'edgeIndex':index}
    result = {'pairedEdges':adjacency.Extent(), 'samples':count, 'missing':missing, 'maxGapMm':max_gap, 'worst':worst}
    if marker is not None and worst is not None:
        edge = adjacency.FindKey(worst['edgeIndex'])
        vertex=BRepBuilderAPI_MakeVertex(gp_Pnt(*marker)).Vertex()
        distance = BRepExtrema_DistShapeShape(edge,vertex)
        result['markerToWorstEdgeMm'] = distance.Value() if distance.IsDone() else None
    return result


def xy_support(shape):
    points = []
    for face in faces(shape):
        surface=BRepAdaptor_Surface(face,True)
        u0,u1,v0,v1=BRepTools.UVBounds_s(face)
        points.extend(tuple3(surface.Value(u0+(u1-u0)*i/16,v0+(v1-v0)*j/16)) for i in range(17) for j in range(17))
    return [max(a*x+b*y for x,y,_ in points) for angle in range(0,360,5)
            for a,b in [(math.cos(math.radians(angle)),math.sin(math.radians(angle)))]]


def flower_protection(before, after):
    def chart(face):
        surface=BRepAdaptor_Surface(face,True)
        u0,u1,v0,v1=BRepTools.UVBounds_s(face)
        return lambda u,v: tuple3(surface.Value(u0+(u1-u0)*u,v0+(v1-v0)*v))

    original, finished = [[chart(item) for item in faces(shape)] for shape in (before,after)]
    if len(original)!=64 or len(finished)!=64:
        raise ValueError('四瓣花应有 64 张对应样条面')
    target_centers = [item(.5,.5) for item in finished]
    pairing = []
    row_counts = [0,0,0,0]
    for prior in original:
        x,y,z = prior(.5,.5)
        radius = math.hypot(x,y)
        if z>3:
            row = 0 if radius>4 else 3
        else:
            row = 1 if radius>4 else 2
        row_counts[row] += 1
        distances = [math.dist((x,y,z),candidate) for candidate in target_centers]
        mate = min(range(64),key=distances.__getitem__)
        if distances[mate]>.8:
            raise ValueError('未找到同区物理样条面')
        pairing.append((row,prior,mate))
    if row_counts!=[16,16,16,16] or len({mate for _,_,mate in pairing})!=64:
        raise ValueError('保护区样条面匹配存在歧义')
    bands = {'bottom':(1.75,2.25,3),'centerHole':(2.5,3.25,3),'outline':(.75,1.25,2)}
    result = {}
    for name,(low,high,axes) in bands.items():
        count,maximum = 0,0.0
        for row, prior, mate in pairing:
            start,end = max(0,low-row),min(1,high-row)
            if end<=start:
                continue
            current=finished[mate]
            for station in range(33):
                u=start+(end-start)*station/32
                for sector_station in range(25):
                    v=sector_station/24
                    maximum=max(maximum, math.dist(prior(u,v)[:axes], current(u,v)[:axes]))
                    count+=1
        result[name]={'maxDriftMm':maximum,'samples':count,'range':[low,high],'axes':'XYZ'[:axes]}
    return result


def sample_energy(shape):
    sample = vertical_probe(shape)
    heights = {(i,j): sample(6+i*.25,10+j*.25) for i in range(-15,16) for j in range(-15,16) if i*i+j*j <= 225}
    energy = []
    for i,j in heights:
        offsets = ((0,0),(-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1))
        values = [heights.get((i+di,j+dj),[]) for di,dj in offsets]
        if any(len(value) != 1 for value in values):
            continue
        center,left,right,bottom,top,bl,tl,br,tr = [value[0] for value in values]
        xx,yy,xy = [(value / .25 ** 2) for value in (left+right-2*center,bottom+top-2*center,(tr+bl-tl-br)/4)]
        energy.append(xx*xx+yy*yy+2*xy*xy)
    return {'stations':len(energy), 'mean':sum(energy)/len(energy), 'peakMm':heights[(0,0)][0]}


def boundary_wires(shape):
    face, = faces(shape)
    outer = BRepTools.OuterWire_s(face)
    wires = []
    for wire in shapes(face,TopAbs_WIRE,native.TopoDS.Wire_s):
        points = []
        for edge in shapes(wire,TopAbs_EDGE,native.TopoDS.Edge_s):
            curve = BRepAdaptor_Curve(edge)
            points += [tuple3(curve.Value(curve.FirstParameter() + i/50 * (curve.LastParameter() - curve.FirstParameter()))) for i in range(51)]
        wires.append({'outer':wire.IsSame(outer), 'closed':BRep_Tool.IsClosed_s(wire), 'points':points})
    return wires


def point_distance(a, b):
    return math.dist(a, b)


def wire_drift(first, second):
    def directed(a, b):
        return max(min(point_distance(point, candidate) for candidate in b) for point in a)
    return max(directed(first,second), directed(second,first))


def inspect(case_id, path, reference, marker=None):
    shape = read_step(path)
    target = {'flower':[25,25,5.8], 'moon':[19,25,4.5], 'frame':[35,25], 'rectangle':[46,30,8], 'fair':[20,20], 'box':[60,40,18]}[case_id]
    dimensions = get_extent(shape)
    solids = shapes(shape,TopAbs_SOLID,native.TopoDS.Solid_s)
    shells = shapes(shape,TopAbs_SHELL,native.TopoDS.Shell_s)
    valid = native.BRepCheck_Analyzer(shape).IsValid()
    closed = bool(shells) and all(BRep_Tool.IsClosed_s(shell) for shell in shells)
    checks = {'valid':valid, 'closed':(not closed if case_id == 'fair' else closed), 'solidCount':len(solids)==(0 if case_id == 'fair' else 1),
              'envelope':all(abs(a-b) <= (.001 if case_id=='rectangle' else .05) for a,b in zip(dimensions,target))}
    exact = {'bounds':native.bounds(shape), 'dimensionsMm':dimensions, 'solidCount':len(solids), 'closed':closed,'volumeMm3':native.volume(shape) if solids else None}
    if case_id in ('flower','frame','rectangle'):
        probe = vertical_probe(shape)
        if case_id == 'flower':
            center,radius = (0,0),1
        elif case_id == 'frame':
            center,radius = (0,10.5),.6
        else:
            center,radius = (8,8),2
        x,y = center
        gauges = [probe(x,y)] + [probe(x+(radius-.001)*math.cos(i*math.pi/4),y+(radius-.001)*math.sin(i*math.pi/4)) for i in range(8)]
        checks['throughHole'] = not any(gauges)
        exact['holeGauges'] = list(map(len,gauges))
        if case_id in ('frame','rectangle'):
            cylinders = native.cylinder_faces(shape)
            exact['cylinders'] = cylinders
            checks['oneBore'] = len(cylinders) == 1 and abs(cylinders[0]['radius']-radius) < 1e-5
        if case_id == 'frame':
            checks['originalOpening'] = not probe(0,0) and bool(probe(1.5,10.5))
        if case_id == 'rectangle':
            target_volume = 46*30*8 - math.pi*4*8 - 46*.8*.8/2
            checks['bevelAndVolume'] = abs(exact['volumeMm3'] - target_volume) < .002 and len(probe(20,.4)) == 2 and abs(max(probe(20,.4))-7.6) < .001
        if case_id == 'flower':
            baseline_shape = read_step(reference)
            start = vertical_probe(baseline_shape)
            positions = [(11,0),(0,11),(-11,0),(0,-11)]
            raises = [max(probe(*position))-max(start(*position)) for position in positions]
            exact['petalHeightChangesMm'] = raises
            checks['onlyDesignatedPetal'] = raises[2] >= .30 and all(abs(raises[i]) <= .02 for i in (0,1,3))
            protection = flower_protection(baseline_shape,shape)
            exact['protectedBands'] = protection
            checks['protectedBands'] = all(item['samples']==26400 and item['maxDriftMm']<=.02 for item in protection.values())
            underside = [(x,y,min(baseline)) for x in range(-8,9) for y in range(-8,9) if (baseline := start(x,y))]
            exact['wholeUndersideMaxShiftMm'] = max(abs(min(probe(x,y))-z) for x,y,z in underside)
            outline = max(abs(a-b) for a,b in zip(xy_support(baseline_shape),xy_support(shape)))
            exact['outlineSupportDriftMm'] = outline
            checks['protectedOutline'] = outline <= .02
    rules = {'frame': frame_dimensions, 'box': box_dimensions}.get(case_id)
    if rules:
        measurements = rules(shape, dimensions, native, vertical_probe(shape))
        exact['deliveryDimensions'] = {'version': 2, 'measurements': measurements}
        checks.update({key: item['pass'] for key, item in measurements.items()})
    if case_id == 'moon':
        exact['seams'] = seam_witness(shape,json.loads(marker) if marker else None)
        seams = exact['seams']
        if marker is not None:
            checks['markerOnWorstPhysicalEdge'] = seams.get('markerToWorstEdgeMm') is not None and seams['markerToWorstEdgeMm']<=.001
        checks['seams'] = seams['missing'] == 0 and seams['samples'] == 51*seams['pairedEdges'] and seams['maxGapMm'] <= .001 and seams['worst']['angleDeg'] <= .30
    if case_id == 'fair':
        before = read_step(reference)
        original_wires, result_wires = boundary_wires(before),boundary_wires(shape)
        checks['twoHoles'] = len(result_wires) == 3 and sum(not wire['outer'] for wire in result_wires)==2 and all(wire['closed'] for wire in result_wires)
        drift = [min(wire_drift(wire['points'], other['points']) for other in result_wires if other['outer']==wire['outer']) for wire in original_wires]
        checks['protectedBoundaries'] = max(drift)<=.001
        first,second = sample_energy(before),sample_energy(shape)
        checks['smootherLocalSurface'] = second['stations']==first['stations'] and second['mean']<first['mean'] and 0 < abs(second['peakMm'] - first['peakMm']) <= .045
        exact['energy'] = {'before':first, 'after':second}
        exact['loopDriftMm'] = drift
    return {'status':'PASS' if all(checks.values()) else 'FAIL', 'pid':os.getpid(), 'checks':checks, 'exact':exact}


if __name__=='__main__':
    print(json.dumps(inspect(*sys.argv[1:])))
