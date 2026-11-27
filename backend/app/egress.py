from ipaddress import ip_address

from pydantic import HttpUrl, TypeAdapter, ValidationError

from .errors import GatewayError


_url = TypeAdapter(HttpUrl)


def normalize_model_url(value: str) -> str:
    try:
        url = _url.validate_python(value)
    except ValidationError as exc:
        raise GatewayError("Invalid model destination", 400, "invalid_model_url") from exc
    if url.username or url.password or url.query or url.fragment:
        raise GatewayError("Model address must not contain credentials, a query, or a fragment", 400, "invalid_model_url")
    return str(url).rstrip("/")


class ModelEgress:
    def __init__(self, production: bool, addresses: list[str]):
        self.production = production
        self.addresses = frozenset(normalize_model_url(address) for address in addresses)

    def check(self, address: str) -> str:
        normalized = normalize_model_url(address)
        if self.production and normalized not in self.addresses:
            raise GatewayError("Model destination is not approved", 403, "model_destination_denied")
        if self.production and normalized.startswith("http://"):
            host = _url.validate_python(normalized).host.strip("[]")
            try:
                loopback = ip_address(host).is_loopback
            except ValueError:
                loopback = False
            if not loopback:
                raise GatewayError("Remote model destinations require HTTPS", 403, "model_https_required")
        return normalized
