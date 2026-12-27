# Deployment staging MAXIUS Research

Deploy only on a dedicated staging VM/server, not the production VPS. The image is built by GitHub Actions on feat/demo-skripsi-maxspeed and published as ghcr.io/rifdanhd/maxius-omni-demo:<verified-commit>. Never use the production image in this stack.

In Dokploy on the staging server, create a separate project and a Docker Compose service using the demo branch and compose.research.staging.yml (Docker Compose, not Swarm Stack). Disable autodeploy until verified. Supply RESEARCH_IMAGE with the successful CI commit tag and set RESEARCH_DB_PASSWORD, RESEARCH_POSTGRES_PASSWORD, JWT_SECRET, PII_ENC_KEY (64 hex characters), and RESEARCH_ADMIN_PASSWORD (at least 16 characters), all distinct and newly generated. Use hex values to avoid URL or Compose interpolation issues. Do not copy the production environment or marketplace credentials.

The setup container initializes only the fresh research database and seeds synthetic fixtures. On future updates, back up the staging volume before migrations and be aware that reseeding rotates the demo admin password. Do not run setup against any pre-existing production database. Never run volume deletion or production migrations.

For HTTPS, point the demo DNS record to the dedicated staging server. Configure a Dokploy domain for gateway only: demo.maxius.id, path /, container port 8080, HTTPS enabled, Let's Encrypt. The gateway is the only service allowed to join the Dokploy ingress network. Inspect Preview Compose before deploying: app, setup and db must remain exclusively on research-private (internal: true); none may have published ports or join the default/Dokploy ingress network. Ensure the staging firewall prevents DB access to production and external marketplace APIs. Use separate registry credentials with read-only package access if the registry requires authentication.

Verify the certificate, sign in as admin-demo, test the research UI and confirm there is no production DB or marketplace connection. Restrict staging access to authorized reviewers. Compose smoke testing in CI does not verify actual DNS, remote networks, firewall or certificate.
