{{/*
Return the name of the chart.
*/}}
{{- define "firecrawl.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Return the fully qualified name of the chart.
*/}}
{{- define "firecrawl.fullname" -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}

{{/*
Required NuQ PostgreSQL password. Fails the render instead of falling back to a
well-known default.
*/}}
{{- define "firecrawl.nuqPostgresPassword" -}}
{{- required "nuqPostgres.auth.password is required; set it in your values overlay" .Values.nuqPostgres.auth.password -}}
{{- end -}}
