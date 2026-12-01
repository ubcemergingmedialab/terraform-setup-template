client_name  = "ubc-eml"
project_name = "planetary"
environment  = "prod"
aws_region   = "ca-central-1"

tags = {
  Owner = "emerging-media-lab"
}

# Text-to-speech (Polly). Set tts_shared_secret as a SENSITIVE HCP variable, not here.
polly_default_voice_id      = "Ruth"
polly_default_engine        = "neural"
polly_default_output_format = "mp3"

# Polly budget alarm. Set budget_alert_emails as an HCP workspace variable (HCL list).
polly_budget_monthly_usd = 10
