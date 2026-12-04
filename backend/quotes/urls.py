from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    CompanySelfProfileView,
    OwnerAuditLogViewSet,
    OwnerCompanyViewSet,
    OwnerInviteViewSet,
    OwnerSecurityAlertViewSet,
    OwnerUserViewSet,
    ProposalViewSet,
    PublicCustomerProposalAcceptView,
    PublicCustomerProposalPdfView,
    PublicCustomerProposalView,
    PublicDepositCheckoutView,
    PublicDepositRefreshView,
    accept_invite,
    auth_login,
    auth_logout,
    auth_me,
    csrf_cookie,
    health,
    owner_recovery,
    stripe_webhook,
)

router = DefaultRouter()
router.register("quotes", ProposalViewSet, basename="proposal")

owner_router = DefaultRouter()
owner_router.register("companies", OwnerCompanyViewSet, basename="owner-company")
owner_router.register("users", OwnerUserViewSet, basename="owner-user")
owner_router.register("invites", OwnerInviteViewSet, basename="owner-invite")
owner_router.register("security/alerts", OwnerSecurityAlertViewSet, basename="owner-alert")
owner_router.register("security/audit-logs", OwnerAuditLogViewSet, basename="owner-audit-log")

urlpatterns = [
    path("health/", health),
    path("auth/csrf/", csrf_cookie),
    path("auth/login/", auth_login),
    path("auth/logout/", auth_logout),
    path("auth/me/", auth_me),
    path("auth/accept-invite/", accept_invite),
    path("auth/owner-recovery/", owner_recovery),
    path("company/profile/", CompanySelfProfileView.as_view()),
    path("public/proposals/<str:token>/", PublicCustomerProposalView.as_view()),
    path("public/proposals/<str:token>/accept/", PublicCustomerProposalAcceptView.as_view()),
    path("public/proposals/<str:token>/pdf/", PublicCustomerProposalPdfView.as_view()),
    path("public/proposals/<str:token>/deposit/checkout/", PublicDepositCheckoutView.as_view()),
    path("public/proposals/<str:token>/deposit/refresh/", PublicDepositRefreshView.as_view()),
    path("payments/stripe/webhook/", stripe_webhook),
    path("owner/", include(owner_router.urls)),
    path("", include(router.urls)),
]
