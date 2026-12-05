variable "environment" {
  description = "Ambiente de execução (dev ou prod)"
  type        = string
  default     = "dev"
}

variable "corrigir_function_name" {
  description = "Nome customizado da Lambda Corrigir Transcrição (opcional; padrão lumina-ocr-corrigir-transcricao-{env})"
  type        = string
  default     = ""
}

variable "formatar_function_name" {
  description = "Nome customizado da Lambda Formatar JSON (opcional; padrão lumina-ocr-formatar-json-{env})"
  type        = string
  default     = ""
}

variable "gemini_api_key" {
  description = "Chave da API do Google Gemini"
  type        = string
  sensitive   = true
}

variable "gemini_models" {
  description = "Lista separada por vírgula de modelos Gemini em ordem de prioridade"
  type        = string
  default     = "gemini-2.5-flash,gemini-3.5-flash,gemini-2.5-flash-lite"
}

variable "corrigir_timeout_seconds" {
  description = "Timeout em segundos da Lambda Corrigir Transcrição"
  type        = number
  default     = 50
}

variable "formatar_timeout_seconds" {
  description = "Timeout em segundos da Lambda Formatar JSON"
  type        = number
  default     = 25
}

variable "corrigir_gemini_timeout_ms" {
  description = "Timeout em milissegundos por tentativa Gemini na Lambda Corrigir Transcrição"
  type        = number
  default     = 20000
}

variable "corrigir_total_budget_ms" {
  description = "Orçamento total em milissegundos para Gemini na Lambda Corrigir Transcrição"
  type        = number
  default     = 22000
}

variable "formatar_gemini_timeout_ms" {
  description = "Timeout em milissegundos por tentativa Gemini na Lambda Formatar JSON"
  type        = number
  default     = 16000
}

variable "formatar_total_budget_ms" {
  description = "Orçamento total em milissegundos para Gemini na Lambda Formatar JSON"
  type        = number
  default     = 22000
}

variable "formatar_invoke_timeout_ms" {
  description = "Timeout em milissegundos da invocação síncrona da Lambda Formatar JSON pela Lambda Corrigir Transcrição"
  type        = number
  default     = 26000
}

variable "log_retention_days" {
  description = "Dias de retenção dos logs no CloudWatch"
  type        = number
  default     = 14
}
