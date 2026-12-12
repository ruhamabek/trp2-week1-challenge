import os
import shlex
from pathlib import Path
from typing import Any, override

from harbor.agents.installed.pi import Pi
from harbor.environments.base import BaseEnvironment

_REPO_ROOT = Path(__file__).resolve().parent
_REMOTE_PLUGIN_DIR = "/opt/routed-harness"


class RoutedPi(Pi):
    """Harbor Pi adapter that installs and traces Copperline's routed-harness plugin."""

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        await super().install(environment)

        await self.exec_as_root(
            environment,
            command=f"mkdir -p {shlex.quote(_REMOTE_PLUGIN_DIR)}/src",
        )
        for rel_file in ("package.json", "policy.json", "tsconfig.json"):
            local_file = _REPO_ROOT / rel_file
            if local_file.exists():
                await environment.upload_file(
                    local_file, f"{_REMOTE_PLUGIN_DIR}/{rel_file}"
                )

        await environment.upload_dir(
            _REPO_ROOT / "src", f"{_REMOTE_PLUGIN_DIR}/src"
        )

        if environment.default_user is not None:
            owner = shlex.quote(str(environment.default_user))
            await self.exec_as_root(
                environment,
                command=f"chown -R {owner} {shlex.quote(_REMOTE_PLUGIN_DIR)}",
            )

        await self.exec_as_agent(
            environment,
            command=(
                "set -euo pipefail; "
                ". ~/.nvm/nvm.sh && "
                f"pi install {shlex.quote(_REMOTE_PLUGIN_DIR)}"
            ),
        )

    @override
    async def exec_as_agent(
        self,
        environment: BaseEnvironment,
        command: str,
        env: dict[str, str] | None = None,
        cwd: str | None = None,
        timeout_sec: int | None = None,
    ) -> Any:
        merged_env = dict(env or {})
        merged_env.setdefault(
            "ROUTER_POLICY_PATH", f"{_REMOTE_PLUGIN_DIR}/policy.json"
        )
        merged_env.setdefault(
            "ROUTER_TRACES_DIR",
            (self.environment_logs_dir / "router-traces").as_posix(),
        )
        merged_env.setdefault("HARBOR_TASK_ID", self.logs_dir.parent.name)

        for key in ("GEMINI_API_KEY", "NVIDIA_API_KEY", "OPENROUTER_API_KEY", "ROUTER_ENGINE"):
            if key not in merged_env and (val := os.environ.get(key)):
                merged_env[key] = val

        return await super().exec_as_agent(
            environment, command, env=merged_env, cwd=cwd, timeout_sec=timeout_sec
        )
