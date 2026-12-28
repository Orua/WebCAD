"""Build five independent OCP boxes, then exercise the STEP oracle in fresh processes."""
import json
from pathlib import Path
import subprocess
import sys

from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt


def cut(first, second):
    operation = BRepAlgoAPI_Cut(first, second)
    if not operation.IsDone():
        raise RuntimeError('Box fixture cut failed')
    return operation.Shape()


def box(wall, floor, center_x, diameter):
    outer = BRepPrimAPI_MakeBox(gp_Pnt(-30, -20, 0), 60, 40, 18).Shape()
    void = BRepPrimAPI_MakeBox(gp_Pnt(-30 + wall, -20 + wall, floor),
                              60 - 2 * wall, 40 - 2 * wall, 19 - floor).Shape()
    drill = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(center_x, 0, -1), gp_Dir(0, 0, 1)),
                                    diameter / 2, floor + 2).Shape()
    return cut(cut(outer, void), drill)


def main(output):
    output.mkdir(parents=True, exist_ok=False)
    oracle = Path(__file__).with_name('upgrade-check.py')
    cases = {
        'control': ((2, 3, 0, 6), None),
        'wall': ((2.2, 3, 0, 6), 'boxWalls'),
        'floor': ((2, 3.2, 0, 6), 'boxFloor'),
        'center': ((2, 3, .2, 6), 'holeCenter'),
        'diameter': ((2, 3, 0, 6.2), 'holeDiameter'),
    }
    reports = {}
    for case, (dimensions, failed_check) in cases.items():
        path = output / (case + '.step')
        writer = STEPControl_Writer()
        if writer.Transfer(box(*dimensions), STEPControl_AsIs) != IFSelect_RetDone or writer.Write(str(path)) != IFSelect_RetDone:
            raise RuntimeError('Could not export box control')
        result = subprocess.run([sys.executable, '-I', '-B', str(oracle), 'box', str(path), ''],
                                check=True, capture_output=True, text=True, encoding='utf-8', timeout=120)
        report = json.loads(result.stdout)
        reports[case] = report
        assert report['status'] == ('FAIL' if failed_check else 'PASS'), report
        primary = set(item[1] for item in cases.values()) - {None}
        assert {key for key in primary if not report['checks'][key]} == ({failed_check} if failed_check else set()), report
        if failed_check:
            assert abs(report['exact']['deliveryDimensions']['measurements'][failed_check]['maxDeviation'] - .2) < 1e-7
    (output / 'results.json').write_text(json.dumps(reports, indent=2), encoding='utf-8')
    print('5/5 box verdicts and four isolated dimension diagnoses')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
