# Security

Snugg has not been independently audited.

## Reporting a problem

Please write to hello@snugg.site with "Security" in the subject rather than opening
a public issue. Say what you did, what happened and which version you used. Please
don't include real vault contents, passwords or recovery keys.

Fixes go into the newest version. Older ones aren't patched.

## How it works

- [Threat model](docs/THREAT_MODEL.md): what's protected and what isn't
- [Cryptography](docs/CRYPTOGRAPHY.md): the choices and why
- [Vault format](docs/VAULT_FORMAT.md): every byte
- [Sync protocol](docs/SYNC_PROTOCOL.md): what storage sees and can do
- [Privacy](docs/PRIVACY.md): every connection Snugg makes
