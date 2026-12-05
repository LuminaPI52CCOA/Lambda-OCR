terraform {
  required_version = ">= 1.5.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.4"
    }
  }
}

# ==============================================================================
# IAM Role (AWS Academy Learner Lab)
# ==============================================================================
data "aws_iam_role" "lab_role" {
  name = "LabRole"
}

# ==============================================================================
# Empacotamento das 2 Lambdas (0 deps npm externas; shared/ incluído no ZIP)
# ==============================================================================
data "archive_file" "corrigir_zip" {
  type        = "zip"
  output_path = "${path.module}/dist/corrigir_transcricao.zip"

  source {
    content  = file("${path.module}/../corrigir-transcricao/src/index.js")
    filename = "corrigir-transcricao/src/index.js"
  }

  source {
    content  = file("${path.module}/../corrigir-transcricao/src/promptBuilder.js")
    filename = "corrigir-transcricao/src/promptBuilder.js"
  }

  source {
    content  = file("${path.module}/../corrigir-transcricao/src/s3Reader.js")
    filename = "corrigir-transcricao/src/s3Reader.js"
  }

  source {
    content  = file("${path.module}/../corrigir-transcricao/src/formatarClient.js")
    filename = "corrigir-transcricao/src/formatarClient.js"
  }

  source {
    content  = file("${path.module}/../shared/geminiClient.js")
    filename = "shared/geminiClient.js"
  }
}

data "archive_file" "formatar_zip" {
  type        = "zip"
  output_path = "${path.module}/dist/formatar_json.zip"

  source {
    content  = file("${path.module}/../formatar-json/src/index.js")
    filename = "formatar-json/src/index.js"
  }

  source {
    content  = file("${path.module}/../formatar-json/src/schema.js")
    filename = "formatar-json/src/schema.js"
  }

  source {
    content  = file("${path.module}/../formatar-json/src/promptBuilder.js")
    filename = "formatar-json/src/promptBuilder.js"
  }

  source {
    content  = file("${path.module}/../shared/geminiClient.js")
    filename = "shared/geminiClient.js"
  }
}

locals {
  corrigir_function_name = var.corrigir_function_name != "" ? var.corrigir_function_name : "lumina-ocr-corrigir-transcricao-${var.environment}"
  formatar_function_name = var.formatar_function_name != "" ? var.formatar_function_name : "lumina-ocr-formatar-json-${var.environment}"
}

# ==============================================================================
# CloudWatch Log Groups
# ==============================================================================
resource "aws_cloudwatch_log_group" "formatar_json_logs" {
  name              = "/aws/lambda/${local.formatar_function_name}"
  retention_in_days = var.log_retention_days
}

resource "aws_cloudwatch_log_group" "corrigir_transcricao_logs" {
  name              = "/aws/lambda/${local.corrigir_function_name}"
  retention_in_days = var.log_retention_days
}

# ==============================================================================
# Lambda 2: Formatar JSON (Structured Outputs Gemini + Validação de Schema)
# ==============================================================================
resource "aws_lambda_function" "formatar_json" {
  function_name    = local.formatar_function_name
  role             = data.aws_iam_role.lab_role.arn
  handler          = "formatar-json/src/index.handler"
  runtime          = "nodejs20.x"
  filename         = data.archive_file.formatar_zip.output_path
  source_code_hash = data.archive_file.formatar_zip.output_base64sha256

  timeout     = var.formatar_timeout_seconds
  memory_size = 256

  environment {
    variables = {
      GEMINI_API_KEY    = var.gemini_api_key
      GEMINI_MODELS     = var.gemini_models
      GEMINI_TIMEOUT_MS = tostring(var.formatar_gemini_timeout_ms)
      TOTAL_BUDGET_MS   = tostring(var.formatar_total_budget_ms)
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.formatar_json_logs
  ]

  tags = {
    Projeto     = "Lumina Odontológica"
    Component   = "OCR Formatar JSON Lambda"
    Environment = var.environment
  }
}

# ==============================================================================
# Lambda 1: Corrigir Transcrição (Textract Text / S3 Vision -> Invoke Lambda 2)
# ==============================================================================
resource "aws_lambda_function" "corrigir_transcricao" {
  function_name    = local.corrigir_function_name
  role             = data.aws_iam_role.lab_role.arn
  handler          = "corrigir-transcricao/src/index.handler"
  runtime          = "nodejs20.x"
  filename         = data.archive_file.corrigir_zip.output_path
  source_code_hash = data.archive_file.corrigir_zip.output_base64sha256

  timeout     = var.corrigir_timeout_seconds
  memory_size = 512

  environment {
    variables = {
      GEMINI_API_KEY            = var.gemini_api_key
      GEMINI_MODELS             = var.gemini_models
      GEMINI_TIMEOUT_MS         = tostring(var.corrigir_gemini_timeout_ms)
      TOTAL_BUDGET_MS           = tostring(var.corrigir_total_budget_ms)
      FORMATAR_JSON_LAMBDA_NAME = aws_lambda_function.formatar_json.function_name
      FORMATAR_TIMEOUT_MS       = tostring(var.formatar_invoke_timeout_ms)
    }
  }

  depends_on = [
    aws_cloudwatch_log_group.corrigir_transcricao_logs,
    aws_lambda_function.formatar_json
  ]

  tags = {
    Projeto     = "Lumina Odontológica"
    Component   = "OCR Corrigir Transcrição Lambda"
    Environment = var.environment
  }
}
