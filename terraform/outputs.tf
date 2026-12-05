output "corrigir_lambda_arn" {
  description = "ARN da Lambda Corrigir Transcrição"
  value       = aws_lambda_function.corrigir_transcricao.arn
}

output "corrigir_function_name" {
  description = "Nome da Lambda Corrigir Transcrição"
  value       = aws_lambda_function.corrigir_transcricao.function_name
}

output "formatar_lambda_arn" {
  description = "ARN da Lambda Formatar JSON"
  value       = aws_lambda_function.formatar_json.arn
}

output "formatar_function_name" {
  description = "Nome da Lambda Formatar JSON"
  value       = aws_lambda_function.formatar_json.function_name
}

output "role_arn" {
  description = "ARN da LabRole utilizada"
  value       = data.aws_iam_role.lab_role.arn
}
