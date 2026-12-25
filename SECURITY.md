# Security Policy

## 🔒 Security Principles

**SuperAi & RAKKYXD** is built with a **local-first and privacy-focused** philosophy:

1. **Your keys and chats stay yours**:
   * API keys are stored encrypted on your computer and sent only to the provider they belong to.
   * Credentials are stored encrypted using system-level secure storage.
   * Nothing is sent to us, except an anonymous usage count if you allow it. See [PRIVACY.md](PRIVACY.md).
2. **Local AI Execution & Sandboxing**:
   * All file operations and shell commands executed by AI agents run locally under your user permissions.
   * Dangerous commands and tool invocations require user approval through the **Tool Permission** system (`auto`, `ask`, `read`, `edit`).
   * The app's local server accepts only the app's own window.
   * Chats with an API provider work inside the project folder. The AI CLIs (Claude Code, Codex and others) follow their own sandbox and the permission you choose for the chat.

---

## 🛡️ Supported Versions

We actively maintain and provide security patches for the following versions:

| Version | Supported |
| :--- | :---: |
| Latest release | ✅ |
| Older releases | ❌ (the app updates itself) |

---

## 🚨 Reporting a Vulnerability

If you discover a security vulnerability or potential privacy issue in SuperAi & RAKKYXD, please do **NOT** open a public GitHub issue.

Instead, please report it privately:
* **Email**: `rakgorak@gmail.com` or contact the maintainer directly via GitHub profile.
* **Include**:
  * Description of the vulnerability.
  * Steps to reproduce or proof-of-concept.
  * Potential impact.

We will acknowledge receipt within 48 hours and work with you to remediate and publish a patch promptly.
