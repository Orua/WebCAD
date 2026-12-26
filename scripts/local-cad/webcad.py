"""Send local precise geometry to an explicitly selected localhost WebCAD tab."""
import base64
import io
import json
from pathlib import Path
import subprocess
import uuid


class WebCADError(RuntimeError):
    def __init__(self, receipt):
        self.receipt = receipt
        self.code = receipt.get("code", "EXCHANGE_FAILED")
        super().__init__(receipt.get("message", self.code))


def brep_bytes(model):
    """A build123d shape, CadQuery shape/workplane, OCP shape, or ASCII BRep bytes."""
    if isinstance(model, (bytes, bytearray, memoryview)):
        data = bytes(model)
        if not data:
            raise ValueError("Empty BRep")
        return data
    from OCP.BRepTools import BRepTools
    from OCP.TopAbs import TopAbs_SHAPE
    from OCP.TopoDS import TopoDS_Shape
    from OCP.TopTools import TopTools_FormatVersion
    if hasattr(model, "vals"):
        items = model.vals()
        if len(items) != 1:
            raise ValueError("Select one shape or construct a compound explicitly")
        model = items[0]
    shape = getattr(model, "wrapped", model)
    if not isinstance(shape, TopoDS_Shape) or shape.IsNull() or shape.ShapeType() == TopAbs_SHAPE:
        raise TypeError("Expected a nonempty OCP shape or a wrapped solid")
    stream = io.BytesIO()
    BRepTools.Write_s(shape, stream, False, False, TopTools_FormatVersion.TopTools_FormatVersion_VERSION_3)
    return stream.getvalue()


def read_brep(data):
    """Restore an OCP shape without an intermediate model file."""
    from OCP.BRep import BRep_Builder
    from OCP.BRepTools import BRepTools
    from OCP.TopoDS import TopoDS_Shape
    shape = TopoDS_Shape()
    BRepTools.Read_s(shape, io.BytesIO(data), BRep_Builder())
    if shape.IsNull():
        raise ValueError("WebCAD returned unreadable BRep")
    return shape


class Workspace:
    def __init__(self, space, page="p1", *, instance=None):
        self.space = int(space) if isinstance(space, str) and space.isdecimal() else space
        self.page = page
        self.instance = instance
        self.instance = self.state()["context"]["documentInstanceId"]

    def _call(self, action, **params):
        key = str(uuid.uuid4())
        data = dict(space=self.space, page=self.page, instance=self.instance,
                    action=action, key=key, **params)
        module = Path(__file__).with_name("exchange.mjs").as_uri().replace("'", "%27")
        # stdin keeps binary data and local paths off the process command line.
        payload = json.dumps(data, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
        script = ("await (await import('" + module + "')).exchange(JSON.parse(" +
                  json.dumps(payload) + "));")
        proc = subprocess.run(["ego-browser", "nodejs"], input=script.encode("ascii"),
                              capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        for stream in (proc.stdout, proc.stderr):
            for line in stream.splitlines():
                if line.startswith(b"WEBCAD:"):
                    try:
                        result = json.loads(base64.b64decode(line[7:], validate=True))
                    except (ValueError, UnicodeError):
                        break
                    if result.get("error") and result.get("status") not in ("read", "partial"):
                        raise WebCADError(result["error"])
                    return result
        raise WebCADError(dict(code="RECEIPT_UNKNOWN", key=key,
                              message="No receipt. Inspect the current state before retrying."))

    def state(self):
        return self._call("state")

    def get_selection(self):
        return self.state()["selection"]

    def push(self, path):
        return self._call("push", path=str(Path(path).resolve(strict=True)))

    def update(self, feature_id, path, *, revision):
        return self._call("update", id=feature_id, revision=revision,
                          path=str(Path(path).resolve(strict=True)))

    def pull(self, body_id, path):
        return self._call("pull", id=body_id, path=str(Path(path).resolve()))

    def show(self, model, name="Model", *, replace=None, revision=None):
        """Append a new shape or replace exactly one import from an earlier receipt."""
        if not isinstance(name, str) or not name.strip() or any(c in name for c in "/\\:\0"):
            raise ValueError("Use a model name without a directory")
        if isinstance(replace, dict):
            if replace.get("instance") != self.instance:
                raise ValueError("Receipt belongs to a different document instance")
            if revision is not None and revision != replace["revision"]:
                raise ValueError("Conflicting replacement revisions")
            revision, replace = replace["revision"], replace["id"]
        if replace is not None and (not isinstance(replace, str) or not replace or revision is None):
            raise ValueError("Replacement needs a feature ID and its reviewed revision")
        if not name.lower().endswith((".brep", ".brp")):
            name += ".brep"
        return self._call("update" if replace is not None else "push", name=name,
                          data=base64.b64encode(brep_bytes(model)).decode("ascii"),
                          id=replace, revision=revision)

    def pull_brep(self, body_id, *, revision):
        """Return verified BRep bytes for one world-space body."""
        import hashlib
        receipt = self._call("pull", id=body_id, revision=revision)
        data = base64.b64decode(receipt["data"], validate=True)
        if hashlib.sha256(data).hexdigest() != receipt["sha256"].removeprefix("sha256:"):
            raise ValueError("Corrupt BRep receipt")
        return data

    def pull_shape(self, body_id, *, revision):
        return read_brep(self.pull_brep(body_id, revision=revision))

    def read(self, method, **args):
        """Use read-only discovery, measurement and inspection methods."""
        return self._call("read", method=method, args=args)

    def read_many(self, requests, *, revision=None):
        """Read up to 20 page queries in order in one browser call, rejecting revision drift."""
        return self._call("readMany", requests=list(requests), revision=revision)

    def workbench(self, method, *, revision, **args):
        """Write a native WebCAD script draft, set parameters, preview, apply or cancel."""
        return self._call("workbench", method=method, revision=revision, args=args)

    def run(self, steps, *, revision):
        """Use WebCAD's native API batch. Inspect partial results before doing more."""
        return self._call("run", steps=steps, revision=revision)

    def add(self, op, params, *, refs=(), revision, name=None, placement=None):
        args = dict(op=op, params=params, refs=list(refs))
        if name is not None:
            args["name"] = name
        if placement is not None:
            args["placement"] = placement
        return self.run([dict(id="feature", method="add", args=args)], revision=revision)
