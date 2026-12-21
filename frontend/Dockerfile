FROM node:22.14.0-alpine AS build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
# The methods page and the oxide card import these published reports.
COPY docs/line_classifier_v1_summary.json /app/docs/
COPY reports/chemcam_assay_external_v1/summary.json /app/reports/chemcam_assay_external_v1/
COPY reports/chemcam_cv_v1/summary.json /app/reports/chemcam_cv_v1/
COPY reports/model_stress_v1/summary.json /app/reports/model_stress_v1/
COPY reports/presentation_data_v1/summary.json /app/reports/presentation_data_v1/
RUN npm run build
FROM nginx:1.28.0-alpine
COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
