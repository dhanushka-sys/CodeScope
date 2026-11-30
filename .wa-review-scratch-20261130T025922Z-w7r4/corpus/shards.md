Order: workload-first, S01-S26 focus shards (alternating pillars), then the rest in manifest order, Cloud Foundations last.
Focus shards: SEC (network/compute/identity/secrets), REL (single task, scaling, DR), OPS (CI/CD, deploy, logging, telemetry)

S01 | security | SEC05 | SEC05-BP01 SEC05-BP02 SEC05-BP03 SEC05-BP04 | focus: ALB SG 0.0.0.0/0:80, no WAF, network layers
S02 | security | SEC06 | SEC06-BP01 SEC06-BP02 SEC06-BP03 SEC06-BP04 SEC06-BP05 | focus: ECR scan-on-push, Fargate compute protection
S03 | security | SEC02 | SEC02-BP01 SEC02-BP02 SEC02-BP03 SEC02-BP04 SEC02-BP05 | focus: GitHub App identity, Secrets Manager
S04 | security | SEC04 | SEC04-BP01 SEC04-BP02 | focus: logging gaps, no alarms
S05 | security | SEC09 | SEC09-BP01 SEC09-BP02 SEC09-BP03 | focus: http-only origin, CloudFront HTTPS, in-transit encryption
S06 | reliability | REL07 | REL07-BP01 REL07-BP02 REL07-BP03 REL07-BP04 | focus: single task, no auto scaling
S07 | reliability | REL11 | REL11-BP01 REL11-BP02 REL11-BP03 REL11-BP04 REL11-BP05 | focus: component failure, circuit breaker
S08 | reliability | REL11 | REL11-BP06 REL11-BP07 | focus: notifications, availability targets
S09 | operational-excellence | OPS03 | OPS03-BP01 OPS03-BP02 OPS03-BP03 OPS03-BP04 OPS03-BP05 | focus: manual deploy, no CI/CD pipeline
S10 | operational-excellence | OPS04 | OPS04-BP01 OPS04-BP02 OPS04-BP03 | focus: deployment safety, rollback
S11 | operational-excellence | OPS01 | OPS01-BP01 OPS01-BP02 OPS01-BP03 OPS01-BP04 | focus: no telemetry, no tracing
S12 | security | SEC03 | SEC03-BP01 SEC03-BP02 SEC03-BP03 SEC03-BP04 SEC03-BP05 | focus: execution role permissions, ECR access
S13 | reliability | REL10 | REL10-BP01 REL10-BP02 REL10-BP03 | focus: 2-AZ subnets, single task
S14 | reliability | REL13 | REL13-BP01 REL13-BP02 REL13-BP03 REL13-BP04 REL13-BP05 | focus: no DR plan, no RTO/RPO
S15 | security | SEC01 | SEC01-BP01 SEC01-BP02 SEC01-BP03 SEC01-BP04 SEC01-BP05 | focus: single-account, no SCPs
S16 | security | SEC01 | SEC01-BP06 SEC01-BP07 | focus: threat model, security features
S17 | security | SEC08 | SEC08-BP01 SEC08-BP02 SEC08-BP03 SEC08-BP04 | focus: encryption at rest, Fargate
S18 | security | SEC07 | SEC07-BP01 SEC07-BP02 SEC07-BP03 SEC07-BP04 | focus: data classification (stateless app)
S19 | security | SEC10 | SEC10-BP01 SEC10-BP02 SEC10-BP03 SEC10-BP04 SEC10-BP05 | focus: incident response
S20 | security | SEC11 | SEC11-BP01 SEC11-BP02 SEC11-BP03 SEC11-BP04 SEC11-BP05 | focus: app security, code review
S21 | security | SEC11 | SEC11-BP06 SEC11-BP07 SEC11-BP08 | focus: package management, deploy programmatically
S22 | reliability | REL06 | REL06-BP01 REL06-BP02 REL06-BP03 REL06-BP04 REL06-BP05 | focus: no alarms, monitoring
S23 | reliability | REL06 | REL06-BP06 REL06-BP07 | focus: tracing, review scope
S24 | reliability | REL08 | REL08-BP01 REL08-BP02 REL08-BP03 REL08-BP04 REL08-BP05 | focus: immutable image, deploy automation
S25 | operational-excellence | OPS02 | OPS02-BP01 OPS02-BP02 OPS02-BP03 OPS02-BP04 OPS02-BP05 | focus: dashboards, metrics
S26 | operational-excellence | OPS02 | OPS02-BP06 | focus: AI observability
S27 | reliability | REL01 | REL01-BP01 REL01-BP02 REL01-BP03 REL01-BP04 REL01-BP05 | rest
S28 | reliability | REL01 | REL01-BP06 | rest
S29 | reliability | REL02 | REL02-BP01 REL02-BP02 | rest
S30 | reliability | REL03 | REL03-BP01 REL03-BP02 REL03-BP03 | rest
S31 | reliability | REL04 | REL04-BP01 REL04-BP02 REL04-BP03 REL04-BP04 | rest
S32 | reliability | REL05 | REL05-BP01 REL05-BP02 REL05-BP03 REL05-BP04 REL05-BP05 | rest
S33 | reliability | REL05 | REL05-BP06 REL05-BP07 | rest
S34 | reliability | REL09 | REL09-BP01 REL09-BP02 REL09-BP03 REL09-BP04 REL09-BP05 | rest
S35 | reliability | REL12 | REL12-BP01 REL12-BP02 REL12-BP03 REL12-BP04 REL12-BP05 | rest
S36 | operational-excellence | OPS05 | OPS05-BP01 OPS05-BP02 OPS05-BP03 OPS05-BP04 | rest
S37 | operational-excellence | OPS06 | OPS06-BP01 OPS06-BP02 OPS06-BP03 | rest
S38 | operational-excellence | OPS07 | OPS07-BP01 OPS07-BP02 OPS07-BP03 | rest
S39 | performance-efficiency | PERF01 | PERF01-BP01 PERF01-BP02 PERF01-BP03 PERF01-BP04 | rest
S40 | performance-efficiency | PERF02 | PERF02-BP01 PERF02-BP02 PERF02-BP03 PERF02-BP04 PERF02-BP05 | rest
S41 | performance-efficiency | PERF03 | PERF03-BP01 PERF03-BP02 PERF03-BP03 PERF03-BP04 PERF03-BP05 | rest
S42 | performance-efficiency | PERF04 | PERF04-BP01 PERF04-BP02 PERF04-BP03 PERF04-BP04 PERF04-BP05 | rest
S43 | performance-efficiency | PERF04 | PERF04-BP06 PERF04-BP07 | rest
S44 | performance-efficiency | PERF05 | PERF05-BP01 PERF05-BP02 PERF05-BP03 PERF05-BP04 PERF05-BP05 | rest
S45 | cost-optimization | COST01 | COST01-BP01 COST01-BP02 COST01-BP03 COST01-BP04 | rest
S46 | cost-optimization | COST02 | COST02-BP01 COST02-BP02 COST02-BP03 | rest
S47 | cost-optimization | COST03 | COST03-BP01 COST03-BP02 COST03-BP03 | rest
S48 | cost-optimization | COST04 | COST04-BP01 COST04-BP02 COST04-BP03 | rest
S49 | cost-optimization | COST05 | COST05-BP01 COST05-BP02 COST05-BP03 COST05-BP04 COST05-BP05 | rest
S50 | cost-optimization | COST05 | COST05-BP06 | rest
S51 | cost-optimization | COST06 | COST06-BP01 COST06-BP02 COST06-BP03 COST06-BP04 | rest
S52 | cost-optimization | COST07 | COST07-BP01 COST07-BP02 COST07-BP03 | rest
S53 | cost-optimization | COST08 | COST08-BP01 COST08-BP02 COST08-BP03 | rest
S54 | cost-optimization | COST09 | COST09-BP01 COST09-BP02 | rest
S55 | cost-optimization | COST10 | COST10-BP01 COST10-BP02 | rest
S56 | sustainability | SUS01 | SUS01-BP01 SUS01-BP02 SUS01-BP03 | rest
S57 | sustainability | SUS02 | SUS02-BP01 SUS02-BP02 SUS02-BP03 SUS02-BP04 | rest
S58 | sustainability | SUS03 | SUS03-BP01 SUS03-BP02 SUS03-BP03 SUS03-BP04 | rest
S59 | sustainability | SUS04 | SUS04-BP01 SUS04-BP02 SUS04-BP03 | rest
S60 | cloud-foundations | FND01 | FND01-BP01 FND01-BP02 FND01-BP03 FND01-BP04 | rest
S61 | cloud-foundations | FND02 | FND02-BP01 FND02-BP02 FND02-BP03 FND02-BP04 FND02-BP05 | rest
S62 | cloud-foundations | FND02 | FND02-BP06 FND02-BP07 FND02-BP08 FND02-BP09 FND02-BP10 | rest
S63 | cloud-foundations | FND03 | FND03-BP01 FND03-BP02 FND03-BP03 | rest
S64 | cloud-foundations | FND04 | FND04-BP01 FND04-BP02 FND04-BP03 FND04-BP04 FND04-BP05 | rest
S65 | cloud-foundations | FND04 | FND04-BP06 FND04-BP07 FND04-BP08 | rest
S66 | cloud-foundations | FND05 | FND05-BP01 FND05-BP02 FND05-BP03 FND05-BP04 FND05-BP05 | rest
S67 | cloud-foundations | FND05 | FND05-BP06 FND05-BP07 FND05-BP08 FND05-BP09 FND05-BP10 | rest
S68 | cloud-foundations | FND05 | FND05-BP11 | rest
S69 | cloud-foundations | FND06-FND07 | FND06-BP01 FND06-BP02 FND06-BP03 FND06-BP04 FND06-BP05 | rest
S70 | cloud-foundations | FND06-FND07 | FND06-BP06 FND07-BP01 FND07-BP02 FND07-BP03 | rest
