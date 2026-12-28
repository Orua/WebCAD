"""Physical dimension witnesses for cut STEP solids. Inputs are world coordinates in millimetres."""
import math

from OCP.BRep import BRep_Tool
from OCP.BRepAlgoAPI import BRepAlgoAPI_Section
from OCP.BRepClass3d import BRepClass3d_SolidClassifier
from OCP.IntCurvesFace import IntCurvesFace_ShapeIntersector
from OCP.ShapeAnalysis import ShapeAnalysis_FreeBounds
from OCP.TopAbs import TopAbs_EDGE, TopAbs_IN
from OCP.TopExp import TopExp_Explorer
from OCP.TopTools import TopTools_HSequenceOfShape
from OCP.TopoDS import TopoDS
from OCP.gp import gp_Dir, gp_Lin, gp_Pln, gp_Pnt


def measured(target, actual, unit, tolerance, positions, *, strict=False):
    values = [actual] if not isinstance(actual, (list, tuple)) else actual
    targets = [target] * len(values) if not isinstance(target, (list, tuple)) else target
    deviations = [abs(a - b) for a, b in zip(values, targets) if a is not None and math.isfinite(a)]
    complete = bool(values) and len(deviations) == len(values) == len(targets)
    maximum = max(deviations) if complete else None
    passed = complete and (maximum < tolerance if strict else maximum <= tolerance)
    return dict(target=target, actual=actual, unit=unit, tolerance=tolerance,
                maxDeviation=maximum, positions=positions, **{'pass': passed})


def section_bounds(shape, axis, offset, native):
    origin = [0, 0, 0]
    origin[axis] = offset
    normal = [int(i == axis) for i in range(3)]
    section = BRepAlgoAPI_Section(shape, gp_Pln(gp_Pnt(*origin), gp_Dir(*normal)), False)
    section.Build()
    if not section.IsDone():
        return []
    edges, wires = TopTools_HSequenceOfShape(), TopTools_HSequenceOfShape()
    explorer = TopExp_Explorer(section.Shape(), TopAbs_EDGE)
    while explorer.More():
        edges.Append(explorer.Current())
        explorer.Next()
    ShapeAnalysis_FreeBounds.ConnectEdgesToWires_s(edges, 1e-6, False, wires)
    results = []
    for i in range(1, wires.Length() + 1):
        wire = TopoDS.Wire_s(wires.Value(i))
        if not BRep_Tool.IsClosed_s(wire):
            return []
        results.append(native.bounds(wire))
    return results


def frame_dimensions(shape, dimensions, native, vertical):
    # Plane normals follow the design's central beam tangents. In each plane
    # the radial plan axis measures width and the section's Z axis measures thickness.
    stations = [(1, 0, -1), (1, 0, 1), (0, 0, -1), (0, 1.5, 1)]
    positions, widths, thicknesses = [], [], []
    sections = {(axis, offset): section_bounds(shape, axis, offset, native)
                for axis, offset, _ in stations}
    for axis, offset, side in stations:
        radial = 'YX'[axis]
        branches = sections[axis, offset]
        matches = [b for b in branches if (b['min' + radial] if side > 0 else -b['max' + radial]) > 0]
        branch = matches[0] if len(matches) == 1 and all(
            b["min" + radial] > 0 or b["max" + radial] < 0 for b in branches) else None
        positions.append(dict(planeAxis='XY'[axis], offsetMm=offset, radialAxis=radial,
                              side=side, branchCount=len(branches), selectedBounds=branch))
        widths.append(branch['max' + radial] - branch['min' + radial] if branch else None)
        thicknesses.append(branch['maxZ'] - branch['minZ'] if branch else None)
    return dict(frameEnvelope=measured([35, 25], dimensions[:2], 'mm', .05, ['X', 'Y']),
                frameWidth=measured(4, widths, 'mm', .05, positions),
                frameThickness=measured(4, thicknesses, 'mm', .05, positions),
                **hole_dimensions(shape, native, vertical, (0, 10.5), .6, .85))


def hole_dimensions(shape, native, vertical, center, radius, surrounding_radius):
    cylinders = native.cylinder_faces(shape)
    bore = cylinders[0] if len(cylinders) == 1 else {}
    direction = bore.get('axis')
    inclination = math.degrees(math.atan2(math.hypot(*direction[:2]), abs(direction[2]))) if direction else None
    x, y = center

    def circle(r):
        return [[x + r * math.cos(a * math.pi / 4), y + r * math.sin(a * math.pi / 4)]
                for a in range(8)]

    clear_positions = [list(center), *circle(radius - .001)]
    material_positions = circle(surrounding_radius)
    classifier = BRepClass3d_SolidClassifier(shape)
    thickness = []
    for a, b in material_positions:
        hits = vertical(a, b)
        if len(hits) != 2:
            thickness.append(0)
            continue
        lo, hi = hits
        classifier.Perform(gp_Pnt(a, b, (lo + hi) / 2), 1e-7)
        thickness.append(int(hi - lo > 1e-6 and classifier.State() == TopAbs_IN))

    cylinder_positions = [{'axisOriginXY': [bore.get('x'), bore.get('y')],
                           'axisDirection': direction, 'faceBounds': bore.get('bounds')}]
    return dict(
        holeDiameter=measured(2 * radius, 2 * bore['radius'] if bore else None, 'mm', 2e-5,
                              cylinder_positions, strict=True),
        holeAxis=measured(0, inclination, 'deg', .001, cylinder_positions),
        holeCenter=measured(list(center), [bore.get('x'), bore.get('y')], 'mm', .05, cylinder_positions),
        holeThrough=measured(0, [len(vertical(*p)) for p in clear_positions], 'intersections', 0, clear_positions),
        holeSurroundingMaterial=measured(1, thickness, 'occupied', 0, material_positions))


def box_dimensions(shape, dimensions, native, vertical):
    # The fixture is centred in XY. Use absolute in-plane stations and a
    # height relative to the floor; these miss the drain and all corners.
    base = native.bounds(shape)['minZ']
    floor_points = [[-12, 0], [12, 0], [0, -9], [0, 9]]
    floor = []
    for point in floor_points:
        hits = vertical(*point)
        floor.append(hits[1] - hits[0] if len(hits) == 2 else None)
    wall_positions = []
    walls = []
    for axis in range(2):
        direction = [int(i == axis) for i in range(3)]
        for station in (-8, 0, 8):
            point = [0, 0, base + 10]
            point[1 - axis] = station
            intersector = IntCurvesFace_ShapeIntersector()
            intersector.Load(shape, 1e-8)
            intersector.Perform(gp_Lin(gp_Pnt(*point), gp_Dir(*direction)), -100, 100)
            hits = sorted(intersector.WParameter(i) for i in range(1, intersector.NbPnt() + 1))
            walls.extend([hits[1] - hits[0], hits[3] - hits[2]] if len(hits) == 4 else [None, None])
            wall_positions.extend(dict(axis='XY'[axis], origin=point[:], side=side) for side in (-1, 1))
    return dict(boxEnvelope=measured([60, 40, 18], dimensions, 'mm', .05, list('XYZ')),
                boxWalls=measured(2, walls, 'mm', .05, wall_positions),
                boxFloor=measured(3, floor, 'mm', .05, floor_points),
                **hole_dimensions(shape, native, vertical, (0, 0), 3, 3.5))
