locals {
  name_prefix = "${var.client_name}-${var.project_name}-${var.environment}"
}

# Unity WebGL build hosted as static files on a private S3 bucket fronted by
# CloudFront (Origin Access Control). A Unity WebGL build is index.html plus a
# Build/ and TemplateData/ folder, so the s3-static-site module serves it as-is.
#
# spa_routing = false: Unity is NOT a client-side-routed SPA. A missing asset
# should return a real 404 instead of being rewritten to index.html (which would
# mask broken Build/ paths and serve HTML where a .wasm/.data is expected).
#
# price_class defaults to PriceClass_100 (US/CA/EU edges) — the cheapest option.
module "site" {
  source = "../../../modules/s3-static-site"

  name_prefix        = local.name_prefix
  bucket_name_suffix = "site"
  spa_routing        = false
}

# ------------------------------------------------------------------------------
# Text-to-speech: Unity -> Function URL -> Lambda -> Amazon Polly -> audio (base64)
# Unity POSTs { text, voiceId? } and gets back { audioBase64, contentType }.
# Public Function URL gated by a shared secret the handler checks (x-chat-secret),
# because a shipped WebGL client cannot SigV4-sign.
# ------------------------------------------------------------------------------
module "tts_backend" {
  source = "../../../modules/polly-tts-backend"

  name_prefix = local.name_prefix
  source_path = "${path.module}/lambda/tts-backend"

  default_voice_id      = var.polly_default_voice_id
  default_engine        = var.polly_default_engine
  default_output_format = var.polly_default_output_format

  auth_type           = "NONE"
  shared_secret       = var.tts_shared_secret
  create_invoker_user = false

  tags = var.tags
}
