from __future__ import annotations

import asyncio
import json
from pathlib import Path
import threading
from types import SimpleNamespace

from app.taxonomy import RISK_CATEGORIES


class Qwen3GuardScorer:
    def __init__(self, backbone_path: Path, head_path: Path, device: str = "cuda:0") -> None:
        try:
            import torch
            from transformers import AutoModelForCausalLM, AutoTokenizer, AwqConfig
        except ImportError as exc:
            raise RuntimeError("install the hf extra to use the local HF adapter") from exc
        self.torch = torch
        self.device = device
        self.config = json.loads((head_path / "config.json").read_text(encoding="utf-8"))
        self._lock = threading.Lock()
        self.layers = [int(item) for item in self.config["pguard_capture_layers"].split(",")]
        self.tokenizer = AutoTokenizer.from_pretrained(backbone_path, local_files_only=True)
        backbone_config = json.loads((backbone_path / "config.json").read_text(encoding="utf-8"))
        quant = backbone_config.get("quantization_config") or {}
        options = {"quantization_config": AwqConfig(
            backend="torch_awq", bits=quant.get("bits", 4), group_size=quant.get("group_size", 128),
            zero_point=quant.get("zero_point", True), version=quant.get("version", "gemm").lower(),
        )} if quant.get("quant_method") == "awq" else {}
        self.model = AutoModelForCausalLM.from_pretrained(
            backbone_path,
            local_files_only=True,
            torch_dtype=torch.float16,
            device_map={"": device},
            attn_implementation="sdpa",
            **options,
        ).eval()
        self.head = self._load_head(head_path)
        self.captured: dict[int, object] = {}
        self.handles = []
        for layer in self.layers:
            self.handles.append(
                self.model.model.layers[layer].register_forward_pre_hook(self._hook(layer), with_kwargs=True)
            )

    def _load_head(self, head_path: Path):
        from src.model.modeling_pguard_ema import PluginGuard

        head = PluginGuard(SimpleNamespace(**self.config))
        state = self.torch.load(head_path / "pytorch_model.bin", map_location="cpu", weights_only=True)
        head.load_state_dict(state, strict=True)
        return head.to(self.device, dtype=self.torch.float32).eval()

    def _hook(self, layer_id: int):
        def capture(_module, args, kwargs):
            self.captured[layer_id] = (args[0] if args else kwargs["hidden_states"]).detach()

        return capture

    def score(self, prompt: str) -> dict[str, float]:
        with self._lock:
            return self._score(prompt)

    def _score(self, prompt: str) -> dict[str, float]:
        from src.utils.template_utils import create_marker_mask

        marked = self.tokenizer.apply_chat_template(
            [{"role": "user", "content": prompt + "<MARKER###1>"}],
            tokenize=False,
            add_generation_prompt=False,
        )
        if len(self.tokenizer.encode(marked, add_special_tokens=False)) > 1024:
            raise ValueError("The local scorer cannot verify this input length")
        batch = create_marker_mask(
            texts=[marked],
            tokenizer=self.tokenizer,
            tokenizer_config=dict(padding=True, truncation=True, max_length=1024, padding_side="left"),
            n_left={1: 10**9},
        )
        input_ids = batch["input_ids"].to(self.device)
        attention_mask = batch["attention_mask"].to(self.device)
        marker_mask = batch["marker_masks"][1].to(self.device)
        if not bool(marker_mask.any()):
            raise ValueError("The local scorer received no scorable tokens")
        return self._forward(input_ids, attention_mask, marker_mask)[0]

    def _forward(self, input_ids, attention_mask, marker_mask):
        self.captured.clear()
        with self.torch.inference_mode():
            result = self.model(input_ids=input_ids, attention_mask=attention_mask, use_cache=False, logits_to_keep=1)
            features = self.torch.stack([self.captured[layer] for layer in self.layers], dim=1).float()
            output = self.head(
                features=features,
                token_type_ids={1: marker_mask},
                label_type=None,
                label_marker=None,
                attention_mask=attention_mask,
            )
        scores: dict[str, float] = {}
        for task_name, logits in zip(
            sorted(self.config["task_schema"], key=lambda name: self.config["task_schema"][name]["task_id"]),
            output.full_classification_logits,
        ):
            probabilities = logits.softmax(-1)[0, -1]
            id2label = self.config["task_schema"][task_name]["id2label"]
            for label_id in range(1, len(probabilities)):
                category = f"{task_name}###{id2label[str(label_id)]}"
                if category in RISK_CATEGORIES:
                    scores[category] = float(probabilities[label_id])
        return scores, int(result.logits[0, -1].argmax())

    async def score_async(self, prompt: str) -> dict[str, float]:
        return await asyncio.to_thread(self.score, prompt)

    def encode_request(self, messages: list[dict[str, str]]) -> list[int]:
        return self.tokenizer.apply_chat_template(
            messages, tokenize=True, return_dict=False, add_generation_prompt=True, enable_thinking=False,
        )

    def next_token(self, tokens: list[int]) -> tuple[dict[str, float], int]:
        with self._lock:
            values = self.torch.tensor([tokens], device=self.device)
            attention = self.torch.ones_like(values)
            marker = self.torch.zeros_like(values)
            marker[:, -1] = 1
            return self._forward(values, attention, marker)

