"""Matriz de permissões por perfil (RN-11, RN-12, RN-13, RN-64).

[SUPOR] Permissões detalhadas — premissa documentada em docs/PREMISSAS.md:
- GESTOR: administra clínica, usuários, cadastros, agenda e financeiro completo; vê auditoria.
          Não acessa conteúdo clínico (prontuário, receitas, documentos).
- SECRETARIA: agenda e cadastros; contas a receber. Sem acesso a conteúdo clínico (RN-13)
          e sem contas a pagar.
- MEDICO: agenda, pacientes, prontuário, receitas e documentos. Lê o prontuário dos pacientes
          da clínica (perfil autorizado, RN-64); edita/assina apenas o que é seu (RN-12, RN-62).
"""
from __future__ import annotations

from enum import Enum


class Perm(str, Enum):
    CLINIC_ADMIN = "clinic.admin"            # dados da clínica, usuários, criação de clínicas
    CATALOG_READ = "catalog.read"            # médicos, especialidades, procedimentos, convênios
    CATALOG_WRITE = "catalog.write"
    PATIENT_READ = "patient.read"
    PATIENT_WRITE = "patient.write"
    AGENDA_READ = "agenda.read"
    AGENDA_WRITE = "agenda.write"
    CLINICAL_READ = "clinical.read"          # prontuário, receitas, documentos
    CLINICAL_WRITE = "clinical.write"        # somente médico (autoria verificada à parte)
    FIN_RECEIVABLE = "finance.receivable"
    FIN_PAYABLE = "finance.payable"
    AUDIT_READ = "audit.read"


ROLE_PERMS: dict[str, set[Perm]] = {
    "GESTOR": {
        Perm.CLINIC_ADMIN, Perm.CATALOG_READ, Perm.CATALOG_WRITE, Perm.PATIENT_READ, Perm.PATIENT_WRITE,
        Perm.AGENDA_READ, Perm.AGENDA_WRITE, Perm.FIN_RECEIVABLE, Perm.FIN_PAYABLE, Perm.AUDIT_READ,
    },
    "SECRETARIA": {
        Perm.CATALOG_READ, Perm.CATALOG_WRITE, Perm.PATIENT_READ, Perm.PATIENT_WRITE,
        Perm.AGENDA_READ, Perm.AGENDA_WRITE, Perm.FIN_RECEIVABLE,
    },
    "MEDICO": {
        Perm.CATALOG_READ, Perm.PATIENT_READ, Perm.PATIENT_WRITE, Perm.AGENDA_READ, Perm.AGENDA_WRITE,
        Perm.CLINICAL_READ, Perm.CLINICAL_WRITE,
    },
}


def perms_for(roles: list[str]) -> set[Perm]:
    result: set[Perm] = set()
    for r in roles:
        result |= ROLE_PERMS.get(str(r), set())
    return result
