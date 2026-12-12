"""Local STEP/BRep exchange with one explicitly chosen ego-browser WebCAD tab."""
import base64
import json
from pathlib import Path
import subprocess


class Workspace:
    def __init__(self, space, page="p1"):
        self.space = int(space)
        self.page = page
        self.instance = None
        self.instance = self.state()["context"]["documentInstanceId"]

    def _call(self, action, **params):
        data = dict(space=self.space, page=self.page, instance=self.instance,
                    action=action, **params)
        encoded = base64.urlsafe_b64encode(json.dumps(data).encode()).decode()
        module = Path(__file__).with_name("exchange.mjs").as_uri().replace("'", "%27")
        cmd = f"await import('{module}#{encoded}')"
        proc = subprocess.run(["ego-browser", "nodejs", "-e", cmd], capture_output=True,
                              encoding="utf8", errors="replace")
        for line in (proc.stdout + "\n" + proc.stderr).splitlines():
            if line.startswith("WEBCAD:"):
                result = json.loads(base64.b64decode(line[7:]))
                if "error" in result:
                    raise RuntimeError(result["error"])
                return result
        raise RuntimeError("No receipt. Inspect state before retrying. " +
                           (proc.stderr or proc.stdout)[-600:])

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
