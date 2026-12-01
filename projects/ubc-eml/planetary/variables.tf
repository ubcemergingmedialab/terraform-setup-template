variable "client_name" {
  type        = string
  description = "Client slug (lowercase, hyphen-separated)."
}

variable "project_name" {
  type        = string
  description = "Project slug."
}

variable "environment" {
  type        = string
  description = "Deployment environment (dev, prod, …)."
  default     = "dev"
}

variable "aws_region" {
  type        = string
  description = "AWS region for all resources."
}

variable "tags" {
  type        = map(string)
  description = "Extra tags merged onto default_tags."
  default     = {}
}

variable "tts_shared_secret" {
  type        = string
  description = "Shared secret the Unity client sends in the x-chat-secret header on TTS requests. Ships with the build; rotate by changing it and re-applying. Set as a SENSITIVE variable in HCP; do not commit."
  sensitive   = true
}

variable "polly_default_voice_id" {
  type        = string
  description = "Default Polly voice when a TTS request omits voiceId."
  default     = "Ruth"
}

variable "polly_default_engine" {
  type        = string
  description = "Default Polly engine (standard | neural | generative | long-form)."
  default     = "neural"
}

variable "polly_default_output_format" {
  type        = string
  description = "Default Polly output format (mp3 | ogg_vorbis | pcm)."
  default     = "mp3"
}
