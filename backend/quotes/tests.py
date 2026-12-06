from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import make_password
from django.core import mail
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.test import override_settings
from rest_framework import status
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from .models import (
    AccountProfile,
    Company,
    Proposal,
    SecurityAlert,
    SecurityAuditLog,
)
from .security import get_or_create_owner_company

User = get_user_model()


def _proposal_payload(customer_name="Jane Doe", **overrides):
    data = {
        "customer_name": customer_name,
        "customer_email": "jane@example.com",
        "customer_phone": "0400 000 000",
        "installation_address": "10 Solar Way",
        "suburb": "Bondi",
        "state": "NSW",
        "postcode": "2026",
        "monthly_bill": "250.00",
        "system_details": {"solar_size_kw": 6.6, "panel_count": 15},
        "pricing": {"system_price": 9500, "estimated_total": 7200},
    }
    data.update(overrides)
    return data


def _signature_payload(name="Jane Doe"):
    stroke = [[0.1 + i * 0.05, 0.5 + (0.1 if i % 2 else -0.1)] for i in range(12)]
    return {"signer_name": name, "accepted_terms": True, "strokes": [stroke]}


@override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"], EMAIL_ASYNC=False)
class MultiCompanySecurityTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.owner_company = get_or_create_owner_company()

        self.owner = User.objects.create_superuser(
            username="platform_owner",
            email="owner@alignsolar.local",
            password="OwnerStrongPassword!99",
        )
        AccountProfile.objects.create(
            user=self.owner,
            company=self.owner_company,
            role=AccountProfile.ROLE_PLATFORM_OWNER,
            full_name="Main Owner",
        )

        self.company_a = Company.objects.create(
            name="SunCoast Solar",
            contact_name="Sam Sun",
            contact_email="hello@suncoast.test",
            contact_phone="02 9000 1111",
            state="NSW",
        )
        self.company_b = Company.objects.create(
            name="Southern Cross Energy",
            contact_name="Pat Energy",
            contact_email="team@southerncross.test",
            contact_phone="03 9000 2222",
            state="VIC",
        )

        self.admin_a = User.objects.create_user(
            username="admin_a",
            email="admin_a@suncoast.test",
            password="ClientPassword!11",
        )
        AccountProfile.objects.create(
            user=self.admin_a,
            company=self.company_a,
            role=AccountProfile.ROLE_COMPANY_ADMIN,
            full_name="Admin A",
        )

        self.staff_a = User.objects.create_user(
            username="staff_a",
            email="staff_a@suncoast.test",
            password="ClientPassword!22",
        )
        AccountProfile.objects.create(
            user=self.staff_a,
            company=self.company_a,
            role=AccountProfile.ROLE_STAFF,
            full_name="Staff A",
        )

        self.staff_b = User.objects.create_user(
            username="staff_b",
            email="staff_b@southerncross.test",
            password="ClientPassword!33",
        )
        AccountProfile.objects.create(
            user=self.staff_b,
            company=self.company_b,
            role=AccountProfile.ROLE_STAFF,
            full_name="Staff B",
        )

    def tearDown(self):
        cache.clear()

    def _login_client(self, username, password, remote_addr="127.0.0.1", enforce_csrf=False):
        client = APIClient(enforce_csrf_checks=enforce_csrf)
        headers = {"REMOTE_ADDR": remote_addr}
        if enforce_csrf:
            csrf_resp = client.get("/api/auth/csrf/", **headers)
            csrf_token = csrf_resp.json()["csrfToken"]
            headers["HTTP_X_CSRFTOKEN"] = csrf_token
        resp = client.post(
            "/api/auth/login/",
            {"username": username, "password": password},
            format="json",
            **headers,
        )
        if enforce_csrf and "csrftoken" in client.cookies:
            headers["HTTP_X_CSRFTOKEN"] = client.cookies["csrftoken"].value
        return client, resp, headers

    def test_unauthenticated_and_no_public_registration(self):
        self.assertEqual(self.client.get("/api/quotes/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post("/api/quotes/", _proposal_payload(), format="json").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/owner/companies/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/owner/security/alerts/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.get("/api/owner/security/audit-logs/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.post("/api/auth/register/", {}, format="json").status_code, status.HTTP_404_NOT_FOUND)

    def test_csrf_enforced_on_login_and_mutations(self):
        client = APIClient(enforce_csrf_checks=True)
        no_csrf = client.post(
            "/api/auth/login/",
            {"username": "staff_a", "password": "ClientPassword!22"},
            format="json",
        )
        self.assertEqual(no_csrf.status_code, status.HTTP_403_FORBIDDEN)

        authed, login_resp, headers = self._login_client("staff_a", "ClientPassword!22", enforce_csrf=True)
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)

        created = authed.post("/api/quotes/", _proposal_payload(), format="json", **headers)
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)

    def test_strict_company_data_isolation_crud(self):
        client_a, resp_a, _ = self._login_client("staff_a", "ClientPassword!22")
        self.assertEqual(resp_a.status_code, status.HTTP_200_OK)

        create_a = client_a.post(
            "/api/quotes/",
            _proposal_payload("Alice Customer", company=self.company_b.id),
            format="json",
        )
        self.assertEqual(create_a.status_code, status.HTTP_201_CREATED)
        prop_a_id = create_a.json()["id"]
        # Company override attempt from client payload must be ignored.
        self.assertEqual(create_a.json()["company"], self.company_a.id)
        self.assertEqual(create_a.json()["company_profile"]["name"], "SunCoast Solar")

        client_b, resp_b, _ = self._login_client("staff_b", "ClientPassword!33")
        self.assertEqual(resp_b.status_code, status.HTTP_200_OK)

        list_b = client_b.get("/api/quotes/")
        self.assertEqual(list_b.status_code, status.HTTP_200_OK)
        self.assertEqual(list_b.json(), [])

        # Company B cannot retrieve, update, or delete Company A's proposal.
        self.assertEqual(client_b.get(f"/api/quotes/{prop_a_id}/").status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(
            client_b.patch(f"/api/quotes/{prop_a_id}/", {"status": "accepted"}, format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            client_b.put(f"/api/quotes/{prop_a_id}/", _proposal_payload("Hijack"), format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(client_b.delete(f"/api/quotes/{prop_a_id}/").status_code, status.HTTP_404_NOT_FOUND)

        # Still intact for Company A.
        self.assertEqual(client_a.get(f"/api/quotes/{prop_a_id}/").status_code, status.HTTP_200_OK)

    def test_only_owner_can_suspend_and_unblock_and_sessions_revoke(self):
        client_admin_a, _, _ = self._login_client("admin_a", "ClientPassword!11")
        client_staff_a, _, _ = self._login_client("staff_a", "ClientPassword!22")
        owner_client, _, _ = self._login_client("platform_owner", "OwnerStrongPassword!99")

        # Company admin cannot access owner security endpoints or unblock/suspend anyone.
        self.assertEqual(
            client_admin_a.post(
                f"/api/owner/users/{self.staff_a.id}/suspend/",
                {"reason": "Unauthorized attempt"},
                format="json",
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            client_admin_a.post(
                f"/api/owner/companies/{self.company_a.id}/unblock/",
                {"reason": "Self unblock attempt"},
                format="json",
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(client_admin_a.get("/api/owner/security/alerts/").status_code, status.HTTP_403_FORBIDDEN)

        # Owner suspends Company A -> existing sessions immediately fail.
        suspend_resp = owner_client.post(
            f"/api/owner/companies/{self.company_a.id}/suspend/",
            {"reason": "Account billing hold"},
            format="json",
        )
        self.assertEqual(suspend_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(client_staff_a.get("/api/quotes/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(client_admin_a.get("/api/quotes/").status_code, status.HTTP_403_FORBIDDEN)

        # Company admin cannot unblock Company A.
        self.assertEqual(
            client_admin_a.post(
                f"/api/owner/companies/{self.company_a.id}/unblock/",
                {"reason": "Trying to unblock"},
                format="json",
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        # Suspended login is rejected.
        _, blocked_login, _ = self._login_client("staff_a", "ClientPassword!22")
        self.assertEqual(blocked_login.status_code, status.HTTP_403_FORBIDDEN)

        # Owner unblocks Company A -> staff can log in again.
        unblock_resp = owner_client.post(
            f"/api/owner/companies/{self.company_a.id}/unblock/",
            {"reason": "Billing cleared"},
            format="json",
        )
        self.assertEqual(unblock_resp.status_code, status.HTTP_200_OK)
        client_staff_a_new, relogin_resp, _ = self._login_client("staff_a", "ClientPassword!22")
        self.assertEqual(relogin_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(client_staff_a_new.get("/api/quotes/").status_code, status.HTTP_200_OK)

        # Audit logs recorded suspension and unblock with reasons.
        events = list(SecurityAuditLog.objects.values_list("event_type", "reason"))
        self.assertIn((SecurityAuditLog.EVENT_OWNER_SUSPEND, "Account billing hold"), events)
        self.assertIn((SecurityAuditLog.EVENT_OWNER_UNBLOCK, "Billing cleared"), events)

    def test_third_active_session_emits_owner_only_warning_signal(self):
        _, r1, _ = self._login_client("staff_a", "ClientPassword!22", remote_addr="10.0.0.1")
        _, r2, _ = self._login_client("staff_a", "ClientPassword!22", remote_addr="10.0.0.2")
        self.assertEqual(r1.status_code, status.HTTP_200_OK)
        self.assertEqual(r2.status_code, status.HTTP_200_OK)
        self.assertEqual(SecurityAlert.objects.filter(alert_type=SecurityAlert.ALERT_MULTI_SESSION).count(), 0)

        # 3rd active session triggers owner-only warning without auto-suspending.
        c3, r3, _ = self._login_client("staff_a", "ClientPassword!22", remote_addr="10.0.0.3")
        self.assertEqual(r3.status_code, status.HTTP_200_OK)
        self.staff_a.profile.refresh_from_db()
        self.assertFalse(self.staff_a.profile.is_suspended)

        alert = SecurityAlert.objects.get(alert_type=SecurityAlert.ALERT_MULTI_SESSION)
        self.assertEqual(alert.company, self.company_a)
        self.assertEqual(alert.username_snapshot, "staff_a")
        self.assertEqual(alert.session_count, 3)
        self.assertIn("do not prove", alert.signal_note)

        # Client cannot read owner alerts; owner can.
        self.assertEqual(c3.get("/api/owner/security/alerts/").status_code, status.HTTP_403_FORBIDDEN)
        owner_client, _, _ = self._login_client("platform_owner", "OwnerStrongPassword!99")
        alerts_resp = owner_client.get("/api/owner/security/alerts/")
        self.assertEqual(alerts_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(alerts_resp.json()[0]["session_count"], 3)
        self.assertEqual(alerts_resp.json()[0]["company_name"], "SunCoast Solar")

    def test_suspicious_probing_suspends_client_and_exempts_owner(self):
        client_b, _, _ = self._login_client("staff_b", "ClientPassword!33")
        for idx in range(5):
            resp = client_b.get(f"/api/quotes/{9000 + idx}/")
            self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)

        self.staff_b.profile.refresh_from_db()
        self.assertTrue(self.staff_b.profile.is_suspended)
        # Active session is immediately revoked / rejected.
        self.assertEqual(client_b.get("/api/quotes/").status_code, status.HTTP_403_FORBIDDEN)

        auto_alert = SecurityAlert.objects.get(alert_type=SecurityAlert.ALERT_AUTO_SUSPEND)
        self.assertEqual(auto_alert.username_snapshot, "staff_b")
        self.assertIn("probe", auto_alert.reason.lower())

        # Platform owner is protected from automatic rules AND manual suspension.
        owner_client, _, _ = self._login_client("platform_owner", "OwnerStrongPassword!99")
        for idx in range(6):
            self.assertEqual(owner_client.get(f"/api/quotes/{9500 + idx}/").status_code, status.HTTP_404_NOT_FOUND)
        self.owner.profile.refresh_from_db()
        self.assertFalse(self.owner.profile.is_suspended)
        self.assertEqual(owner_client.get("/api/quotes/").status_code, status.HTTP_200_OK)

        # Owner cannot be suspended via API or model save.
        self.assertEqual(
            owner_client.post(
                f"/api/owner/users/{self.owner.id}/suspend/",
                {"reason": "Attempted owner suspension"},
                format="json",
            ).status_code,
            status.HTTP_400_BAD_REQUEST,
        )
        self.owner.profile.is_suspended = True
        with self.assertRaises(ValidationError):
            self.owner.profile.clean()

    def test_failed_login_rate_limiting_without_locking_owner(self):
        for _ in range(5):
            _, failed, _ = self._login_client("platform_owner", "WrongPassword!", remote_addr="203.0.113.10")
            self.assertEqual(failed.status_code, status.HTTP_401_UNAUTHORIZED)

        _, throttled, _ = self._login_client("platform_owner", "WrongPassword!", remote_addr="203.0.113.10")
        self.assertEqual(throttled.status_code, status.HTTP_429_TOO_MANY_REQUESTS)

        # Owner account itself was not suspended and still works from an unthrottled IP.
        _, ok_resp, _ = self._login_client("platform_owner", "OwnerStrongPassword!99", remote_addr="203.0.113.11")
        self.assertEqual(ok_resp.status_code, status.HTTP_200_OK)

    def test_owner_invite_and_customer_share_link_separation(self):
        owner_client, _, _ = self._login_client("platform_owner", "OwnerStrongPassword!99")
        invite_resp = owner_client.post(
            "/api/owner/invites/",
            {
                "company": self.company_a.id,
                "email": "newstaff@suncoast.test",
                "full_name": "New Staff",
                "role": AccountProfile.ROLE_STAFF,
            },
            format="json",
        )
        self.assertEqual(invite_resp.status_code, status.HTTP_201_CREATED)
        raw_token = invite_resp.json()["invite_token"]

        accept_resp = self.client.post(
            "/api/auth/accept-invite/",
            {
                "token": raw_token,
                "username": "new_staff_a",
                "password": "StrongInvitePass!77",
            },
            format="json",
        )
        self.assertEqual(accept_resp.status_code, status.HTTP_201_CREATED)

        # Invite cannot be reused.
        reuse_resp = self.client.post(
            "/api/auth/accept-invite/",
            {
                "token": raw_token,
                "username": "another_user",
                "password": "StrongInvitePass!77",
            },
            format="json",
        )
        self.assertEqual(reuse_resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Invited staff can create a proposal and generate an isolated customer link.
        staff_client, login_resp, _ = self._login_client("new_staff_a", "StrongInvitePass!77")
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)
        prop_resp = staff_client.post("/api/quotes/", _proposal_payload("Customer One"), format="json")
        self.assertEqual(prop_resp.status_code, status.HTTP_201_CREATED)
        share_token = prop_resp.json()["share_token"]

        # Customer link works without login and reveals only that proposal + company contact info.
        public_client = APIClient()
        pub_resp = public_client.get(f"/api/public/proposals/{share_token}/")
        self.assertEqual(pub_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(pub_resp.json()["customer_name"], "Customer One")
        self.assertEqual(pub_resp.json()["company_profile"]["name"], "SunCoast Solar")
        self.assertNotIn("customer_email", pub_resp.json())

        # Customer cannot use share token or unauthenticated access for staff routes.
        self.assertEqual(public_client.get("/api/quotes/").status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(public_client.get("/api/public/proposals/invalid-token/").status_code, status.HTTP_404_NOT_FOUND)

    def test_owner_recovery_cli_and_break_glass_endpoint(self):
        client_owner, _, _ = self._login_client("platform_owner", "OwnerStrongPassword!99")
        call_command(
            "reset_owner_access",
            username="platform_owner",
            password="RecoveredPassword!123",
        )
        # Old session was revoked by recovery.
        self.assertEqual(client_owner.get("/api/quotes/").status_code, status.HTTP_403_FORBIDDEN)

        _, relogin, _ = self._login_client("platform_owner", "RecoveredPassword!123")
        self.assertEqual(relogin.status_code, status.HTTP_200_OK)

        recovery_hash = make_password("OfflineBreakGlassKey-999")
        with override_settings(OWNER_RECOVERY_KEY_HASH=recovery_hash):
            resp = self.client.post(
                "/api/auth/owner-recovery/",
                {
                    "username": "platform_owner",
                    "recovery_key": "OfflineBreakGlassKey-999",
                    "new_password": "BreakGlassNewPassword!55",
                },
                format="json",
            )
            self.assertEqual(resp.status_code, status.HTTP_200_OK)
            _, relogin2, _ = self._login_client("platform_owner", "BreakGlassNewPassword!55")
            self.assertEqual(relogin2.status_code, status.HTTP_200_OK)

    def test_existing_proposals_stay_preserved_in_owner_company(self):
        proposal = Proposal.objects.create(company=self.owner_company, **_proposal_payload("Existing Customer"))
        self.assertEqual(proposal.company, self.owner_company)
        self.assertTrue(bool(proposal.share_token))

    def test_sent_proposals_can_be_edited_and_deleted_to_bin_then_restored_or_purged(self):
        client_a, _, _ = self._login_client("staff_a", "ClientPassword!22")
        client_b, _, _ = self._login_client("staff_b", "ClientPassword!33")
        created = client_a.post("/api/quotes/", _proposal_payload("Draft Customer"), format="json")
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        prop_id = created.json()["id"]
        token = created.json()["share_token"]

        # Mark as sent -> sent proposals can still be edited by their company.
        sent = client_a.patch(f"/api/quotes/{prop_id}/", {"status": "sent"}, format="json")
        self.assertEqual(sent.status_code, status.HTTP_200_OK)
        edited = client_a.put(
            f"/api/quotes/{prop_id}/",
            _proposal_payload("Updated Sent Customer"),
            format="json",
        )
        self.assertEqual(edited.status_code, status.HTTP_200_OK)
        self.assertEqual(edited.json()["customer_name"], "Updated Sent Customer")

        # Mark as accepted -> deleting moves proposal to Bin (soft-delete) and disables public link.
        accepted = client_a.patch(f"/api/quotes/{prop_id}/", {"status": "accepted"}, format="json")
        self.assertEqual(accepted.status_code, status.HTTP_200_OK)
        self.assertEqual(client_a.delete(f"/api/quotes/{prop_id}/").status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(client_a.get(f"/api/quotes/{prop_id}/").status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(APIClient().get(f"/api/public/proposals/{token}/").status_code, status.HTTP_404_NOT_FOUND)

        # Bin shows deleted proposal for Company A only.
        bin_a = client_a.get("/api/quotes/bin/")
        self.assertEqual(bin_a.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in bin_a.json()], [prop_id])
        self.assertEqual(client_b.get("/api/quotes/bin/").json(), [])
        self.assertEqual(client_b.post(f"/api/quotes/{prop_id}/restore/", {}, format="json").status_code, status.HTTP_404_NOT_FOUND)

        # Restore from Bin -> reappears in active quotes and customer link works again.
        restored = client_a.post(f"/api/quotes/{prop_id}/restore/", {}, format="json")
        self.assertEqual(restored.status_code, status.HTTP_200_OK)
        self.assertEqual(client_a.get(f"/api/quotes/{prop_id}/").status_code, status.HTTP_200_OK)
        self.assertEqual(APIClient().get(f"/api/public/proposals/{token}/").status_code, status.HTTP_200_OK)

        # Delete again -> permanently delete from Bin.
        self.assertEqual(client_a.delete(f"/api/quotes/{prop_id}/").status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(client_a.delete(f"/api/quotes/{prop_id}/permanent/").status_code, status.HTTP_204_NO_CONTENT)
        self.assertEqual(client_a.get("/api/quotes/bin/").json(), [])

    def test_send_proposal_email_to_customer(self):
        client_a, _, _ = self._login_client("staff_a", "ClientPassword!22")
        client_b, _, _ = self._login_client("staff_b", "ClientPassword!33")
        created = client_a.post("/api/quotes/", _proposal_payload("Email Customer"), format="json")
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        prop_id = created.json()["id"]
        share_token = created.json()["share_token"]

        # Helpful validation error when SMTP password is not configured yet.
        with override_settings(
            EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend",
            EMAIL_HOST_USER="alignsolarau@gmail.com",
            EMAIL_HOST_PASSWORD="",
        ):
            missing_pw = client_a.post(f"/api/quotes/{prop_id}/send-email/", {}, format="json")
            self.assertEqual(missing_pw.status_code, status.HTTP_400_BAD_REQUEST)

        # Cross-company isolation still blocks sending another company's proposal.
        with override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend"):
            self.assertEqual(
                client_b.post(f"/api/quotes/{prop_id}/send-email/", {}, format="json").status_code,
                status.HTTP_404_NOT_FOUND,
            )

            mail.outbox.clear()
            sent = client_a.post(f"/api/quotes/{prop_id}/send-email/", {}, format="json")
            self.assertEqual(sent.status_code, status.HTTP_200_OK)
            self.assertEqual(sent.json()["proposal"]["status"], "sent")
            self.assertEqual(len(mail.outbox), 1)
            self.assertEqual(mail.outbox[0].to, ["jane@example.com"])
            self.assertIn(f"/p/{share_token}", mail.outbox[0].body)
            self.assertLess(len(mail.outbox[0].body), 400)

        # Customer can accept the proposal via their private share token.
        public_client = APIClient()
        unsigned = public_client.post(f"/api/public/proposals/{share_token}/accept/", {}, format="json")
        self.assertEqual(unsigned.status_code, status.HTTP_400_BAD_REQUEST)
        accept_resp = public_client.post(
            f"/api/public/proposals/{share_token}/accept/", _signature_payload(), format="json"
        )
        self.assertEqual(accept_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(accept_resp.json()["status"], "accepted")
        self.assertEqual(
            public_client.post("/api/public/proposals/invalid-token/accept/", {}, format="json").status_code,
            status.HTTP_404_NOT_FOUND,
        )

    def test_custom_share_link_pdf_download_and_owner_force_logout(self):
        client_a, _, _ = self._login_client("staff_a", "ClientPassword!22")
        owner_client, _, _ = self._login_client("platform_owner", "OwnerStrongPassword!99")

        created = client_a.post("/api/quotes/", _proposal_payload("Rakesh Customer"), format="json")
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        prop_id = created.json()["id"]
        old_token = created.json()["share_token"]

        # Invalid link slug is rejected.
        self.assertEqual(
            client_a.patch(f"/api/quotes/{prop_id}/", {"share_token": "ab"}, format="json").status_code,
            status.HTTP_400_BAD_REQUEST,
        )

        # Custom link slug works and is immediately visible to the customer.
        updated_link = client_a.patch(
            f"/api/quotes/{prop_id}/",
            {"share_token": "rakesh-25-moore"},
            format="json",
        )
        self.assertEqual(updated_link.status_code, status.HTTP_200_OK)
        self.assertEqual(updated_link.json()["share_token"], "rakesh-25-moore")

        public_client = APIClient()
        self.assertEqual(public_client.get(f"/api/public/proposals/{old_token}/").status_code, status.HTTP_404_NOT_FOUND)
        pub_resp = public_client.get("/api/public/proposals/rakesh-25-moore/")
        self.assertEqual(pub_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(pub_resp.json()["customer_name"], "Rakesh Customer")

        # PDF downloads work for authenticated staff, preview drafts, and public customer link.
        staff_pdf = client_a.get(f"/api/quotes/{prop_id}/pdf/")
        self.assertEqual(staff_pdf.status_code, status.HTTP_200_OK)
        self.assertEqual(staff_pdf["Content-Type"], "application/pdf")
        self.assertTrue(staff_pdf.content.startswith(b"%PDF-1.4"))

        preview_pdf = client_a.post("/api/quotes/preview-pdf/", _proposal_payload("Live Draft"), format="json")
        self.assertEqual(preview_pdf.status_code, status.HTTP_200_OK)
        self.assertTrue(preview_pdf.content.startswith(b"%PDF-1.4"))

        public_pdf = public_client.get("/api/public/proposals/rakesh-25-moore/pdf/")
        self.assertEqual(public_pdf.status_code, status.HTTP_200_OK)
        self.assertTrue(public_pdf.content.startswith(b"%PDF-1.4"))

        # Owner can force-logout an active user session immediately.
        revoke_resp = owner_client.post(
            f"/api/owner/users/{self.staff_a.id}/revoke-sessions/",
            {"reason": "Owner forced logout"},
            format="json",
        )
        self.assertEqual(revoke_resp.status_code, status.HTTP_200_OK)
        self.assertGreaterEqual(revoke_resp.json()["revoked_sessions"], 1)
        self.assertEqual(client_a.get("/api/quotes/").status_code, status.HTTP_403_FORBIDDEN)

    def test_internal_note_and_commission_hidden_and_estimate_cannot_be_signed(self):
        client_a, login_resp, _ = self._login_client("staff_a", "ClientPassword!22")
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)
        create_resp = client_a.post(
            "/api/quotes/",
            _proposal_payload(
                customer_name="Estimate Client",
                system_details={
                    "delivery_mode": "estimate",
                    "customer_note": "Visible to client",
                    "internal_note": "Secret margin note",
                },
                pricing={
                    "system_price": 10000,
                    "commission": 500,
                    "discount": 200,
                    "estimated_total": 9800,
                },
            ),
            format="json",
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        proposal = create_resp.json()
        proposal_id = proposal["id"]
        share_token = proposal["share_token"]

        # Staff detail endpoint retains internal_note and commission.
        staff_resp = client_a.get(f"/api/quotes/{proposal_id}/")
        self.assertEqual(staff_resp.status_code, status.HTTP_200_OK)
        staff_data = staff_resp.json()
        self.assertEqual(staff_data["system_details"].get("internal_note"), "Secret margin note")
        self.assertEqual(staff_data["pricing"].get("commission"), 500)

        # Public proposal endpoint strips internal_note and commission while keeping public fields.
        anon = APIClient()
        public_resp = anon.get(f"/api/public/proposals/{share_token}/")
        self.assertEqual(public_resp.status_code, status.HTTP_200_OK)
        public_data = public_resp.json()
        self.assertEqual(public_data["system_details"].get("delivery_mode"), "estimate")
        self.assertEqual(public_data["system_details"].get("customer_note"), "Visible to client")
        self.assertNotIn("internal_note", public_data["system_details"])
        self.assertEqual(public_data["pricing"].get("discount"), 200)
        self.assertNotIn("commission", public_data["pricing"])

        # Estimate-only delivery mode cannot be accepted/signed online.
        accept_resp = anon.post(
            f"/api/public/proposals/{share_token}/accept/",
            {"signer_name": "Estimate Client", "accepted_terms": True},
            format="json",
        )
        self.assertEqual(accept_resp.status_code, status.HTTP_400_BAD_REQUEST)

        # Public PDF renders cleanly without internal_note or binding agreement clauses.
        pdf_resp = anon.get(f"/api/public/proposals/{share_token}/pdf/")
        self.assertEqual(pdf_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(pdf_resp.content.startswith(b"%PDF-1.4"))
        self.assertNotIn(b"Secret margin note", pdf_resp.content)
        self.assertNotIn(b"Full agreement terms.", pdf_resp.content)

    def test_agreement_terms_and_schedules_rendered_in_proposal_pdf(self):
        client_a, login_resp, _ = self._login_client("staff_a", "ClientPassword!22")
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)
        create_resp = client_a.post(
            "/api/quotes/",
            _proposal_payload(
                customer_name="Agreement Client",
                system_details={
                    "delivery_mode": "agreement",
                    "sale_origin": "customer_initiated",
                    "grid_application": "retailer",
                    "strata_approval": "not_applicable",
                    "valid_from": "2026-12-01",
                    "valid_until": "2026-12-15",
                    "special_conditions": "TERMINATION OF CONTRACT:- Custom 5 day cooling off.",
                    "site_work": {
                        "switchboard": {"needed": True, "description": "Main board upgrade"},
                        "subboard": {"needed": True, "description": "Battery sub-board"},
                    },
                },
                pricing={
                    "system_price": 10000,
                    "discount": 200,
                    "estimated_total": 9800,
                },
            ),
            format="json",
        )
        self.assertEqual(create_resp.status_code, status.HTTP_201_CREATED)
        share_token = create_resp.json()["share_token"]

        anon = APIClient()
        pdf_resp = anon.get(f"/api/public/proposals/{share_token}/pdf/")
        self.assertEqual(pdf_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(pdf_resp.content.startswith(b"%PDF-1.4"))
        for expected in (
            b"Full agreement terms.",
            b"1. Interpretation",
            b"3. New Energy Tech Consumer Code",
            b"11. STCs and other Government Certificates",
            b"12. Miscellaneous",
            b"Schedule 1 - Special Conditions",
            b"Schedule 2 - Schedule of Rates",
            b"Schedule 3 - System Specifications",
            b"Custom 5 day cooling off.",
            b"2026-12-01",
            b"2026-12-15",
            b"Main board upgrade",
            b"Battery sub-board",
        ):
            self.assertIn(expected, pdf_resp.content)


class ProposalPdfPerformanceTests(APITestCase):
    def _payload(self, performance):
        return {
            "id": 7,
            "customer_name": "Test Customer",
            "system_details": {"solar_size_kw": 8.8, "performance": performance},
            "pricing": {"system_price": 16000, "estimated_total": 13720},
        }

    def test_pdf_includes_generation_and_savings(self):
        from .pdf import render_proposal_pdf

        performance = {
            "zone": "3",
            "annual_kwh": 10274,
            "daily_average_kwh": 28.1,
            "monthly_kwh": [1127, 956, 941, 780, 688, 600, 620, 688, 780, 941, 1025, 1127],
            "co2_tonnes_per_year": 7.0,
            "savings": {
                "year1_savings": 2555.08,
                "monthly_savings": 212.92,
                "bill_before_monthly": 350,
                "bill_after_monthly": 137.08,
                "bill_credit_monthly": 0,
                "payback_years": 5.4,
                "savings_25yr": 87106.48,
                "usage_covered_pct": 64,
            },
        }
        pdf = render_proposal_pdf(self._payload(performance))
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertIn(b"ESTIMATED GENERATION & SAVINGS", pdf)
        self.assertIn(b"10,274 kWh", pdf)
        # The customer PDF leaves the payback period out.
        self.assertNotIn(b"Payback", pdf)
        self.assertNotIn(b"5.4 years", pdf)

    def test_pdf_has_powered_by_footer_on_every_page(self):
        import re

        from .pdf import render_proposal_pdf

        pdf = render_proposal_pdf(self._payload(None))
        pages = int(re.search(rb"/Count (\d+)", pdf).group(1))
        self.assertGreaterEqual(pages, 1)
        self.assertEqual(pdf.count(b"Powered by alignsolar-au.site"), pages)

    def test_pdf_without_performance_still_renders(self):
        from .pdf import render_proposal_pdf

        for performance in (None, {}, {"annual_kwh": 0}, "bad"):
            pdf = render_proposal_pdf(self._payload(performance))
            self.assertTrue(pdf.startswith(b"%PDF-1.4"))
            self.assertNotIn(b"ESTIMATED GENERATION", pdf)

    def test_pdf_omits_inverter_without_solar_or_battery(self):
        from .pdf import render_proposal_pdf

        def payload(services):
            return {
                "id": 9,
                "customer_name": "Test Customer",
                "system_details": {
                    "services": services,
                    "inverter_type": "hybrid",
                    "inverter_model": "INV-TEST-77",
                },
                "pricing": {"system_price": 1000, "estimated_total": 900},
            }

        self.assertNotIn(b"INV-TEST-77", render_proposal_pdf(payload(["heat_pump"])))
        self.assertIn(b"INV-TEST-77", render_proposal_pdf(payload(["solar_pv"])))
        self.assertIn(b"INV-TEST-77", render_proposal_pdf(payload(["battery"])))

    def test_direct_payment_schedule_defaults_and_overrides(self):
        from .pdf import _direct_payment_schedule

        # Default: A$100 deposit, the rest split evenly.
        self.assertEqual(_direct_payment_schedule(2800, 100, {}), (100.0, 1350.0, 1350.0))
        # One stage entered: the other takes what is left.
        self.assertEqual(
            _direct_payment_schedule(2800, 100, {"payment_schedule": {"stock_delivery": 1000}}),
            (100.0, 1000.0, 1700.0),
        )
        self.assertEqual(
            _direct_payment_schedule(2800, 100, {"payment_schedule": {"balance": 500}}),
            (100.0, 2200.0, 500.0),
        )
        # Both entered: used as given.
        self.assertEqual(
            _direct_payment_schedule(2800, 500, {"payment_schedule": {"stock_delivery": 1000, "balance": 1300}}),
            (500.0, 1000.0, 1300.0),
        )
        # A zero deposit is honoured rather than replaced by the default.
        self.assertEqual(_direct_payment_schedule(2800, 0, {}), (0.0, 1400.0, 1400.0))
        # Blank or junk overrides fall back to the default split.
        self.assertEqual(
            _direct_payment_schedule(2800, 100, {"payment_schedule": {"stock_delivery": "", "balance": "x"}}),
            (100.0, 1350.0, 1350.0),
        )


@override_settings(
    PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"],
    STRIPE_SECRET_KEY="sk_test_dummy",
    STRIPE_WEBHOOK_SECRET="whsec_test_secret",
)
class SignatureAndDepositTests(APITestCase):
    def setUp(self):
        from .models import Proposal

        cache.clear()
        self.company = Company.objects.create(name="Bright Roofs Solar", contact_email="hi@bright.test")
        self.staff = User.objects.create_user(username="bright_staff", password="ClientPassword!44")
        AccountProfile.objects.create(user=self.staff, company=self.company, role=AccountProfile.ROLE_STAFF)
        self.proposal = Proposal.objects.create(
            company=self.company,
            customer_name="Jane Doe",
            customer_email="jane@example.com",
            customer_phone="0400 000 000",
            installation_address="10 Solar Way",
            suburb="Bondi",
            state="NSW",
            postcode="2026",
            system_details={"delivery_mode": "agreement", "internal_note": "margin"},
            pricing={"estimated_total": 7200, "deposit_due": 500, "commission": 300},
            status="sent",
        )
        self.token = self.proposal.share_token
        self.public = APIClient()

    def _sign(self, payload=None):
        return self.public.post(
            f"/api/public/proposals/{self.token}/accept/", payload or _signature_payload(), format="json"
        )

    def _staff_client(self):
        client = APIClient()
        resp = client.post(
            "/api/auth/login/", {"username": "bright_staff", "password": "ClientPassword!44"}, format="json"
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        return client

    def test_signature_validation(self):
        good_strokes = _signature_payload()["strokes"]
        bad_payloads = [
            {"signer_name": "Jane", "accepted_terms": False, "strokes": good_strokes},
            {"signer_name": "J", "accepted_terms": True, "strokes": good_strokes},
            {"signer_name": "Jane", "accepted_terms": True, "strokes": []},
            {"signer_name": "Jane", "accepted_terms": True, "strokes": [[[0.1, 0.1], [0.2, 0.2]]]},
            {"signer_name": "Jane", "accepted_terms": True, "strokes": [[[5, 5]] * 20]},
            {"signer_name": "Jane", "accepted_terms": True, "strokes": "not-a-list"},
        ]
        for payload in bad_payloads:
            self.assertEqual(self._sign(payload).status_code, status.HTTP_400_BAD_REQUEST, payload)
        self.proposal.refresh_from_db()
        self.assertEqual(self.proposal.status, "sent")

    def test_sign_records_evidence_and_locks_proposal(self):
        from .agreements import proposal_document_hash
        from .models import ProposalSignature

        resp = self._sign()
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        body = resp.json()
        self.assertEqual(body["status"], "accepted")
        self.assertEqual(body["signature"]["signer_name"], "Jane Doe")
        self.assertNotIn("ip_address", body["signature"])
        self.assertEqual(body["deposit"]["status"], "unpaid")
        self.assertEqual(body["deposit"]["amount"], "500.00")

        sig = ProposalSignature.objects.get(proposal=self.proposal)
        self.assertEqual(sig.document_hash, proposal_document_hash(self.proposal))
        self.assertTrue(SecurityAuditLog.objects.filter(event_type="proposal_signed").exists())

        # A second signature is refused.
        self.assertEqual(self._sign().status_code, status.HTTP_409_CONFLICT)

        # Staff can no longer change content, but can still change link settings.
        staff = self._staff_client()
        url = f"/api/quotes/{self.proposal.id}/"
        self.assertEqual(
            staff.patch(url, {"pricing": {"estimated_total": 1}}, format="json").status_code,
            status.HTTP_409_CONFLICT,
        )
        self.assertEqual(staff.patch(url, {"share_enabled": True}, format="json").status_code, status.HTTP_200_OK)
        detail = staff.get(url).json()
        self.assertIn("ip_address", detail["signature"])

        pdf = self.public.get(f"/api/public/proposals/{self.token}/pdf/").content
        self.assertIn(b"SIGNED AGREEMENT", pdf)
        self.assertIn(b"Jane Doe", pdf)

    def test_public_pdf_shows_customer_contact_details(self):
        pdf = self.public.get(f"/api/public/proposals/{self.token}/pdf/").content
        self.assertIn(b"jane@example.com", pdf)
        self.assertIn(b"0400 000 000", pdf)
        self.assertIn(f"/p/{self.token}".encode(), pdf)
        # The public JSON still keeps contact details out.
        public = self.public.get(f"/api/public/proposals/{self.token}/").json()
        self.assertNotIn("customer_email", public)
        self.assertNotIn("customer_phone", public)

    def test_deposit_requires_signature(self):
        resp = self.public.post(f"/api/public/proposals/{self.token}/deposit/checkout/", {}, format="json")
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)

    @override_settings(STRIPE_SECRET_KEY="")
    def test_deposit_unavailable_without_stripe_key(self):
        self._sign()
        resp = self.public.post(f"/api/public/proposals/{self.token}/deposit/checkout/", {}, format="json")
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        public = self.public.get(f"/api/public/proposals/{self.token}/").json()
        self.assertFalse(public["deposit"]["online_payment_available"])

    def test_checkout_uses_saved_deposit_and_refresh_marks_paid(self):
        from unittest import mock

        from .models import DepositPayment

        self._sign()
        fake_session = {"id": "cs_test_123", "url": "https://checkout.stripe.com/c/pay/cs_test_123", "currency": "aud"}
        with mock.patch("quotes.payments._request", return_value=fake_session) as req:
            resp = self.public.post(
                f"/api/public/proposals/{self.token}/deposit/checkout/",
                {"amount": 1},  # ignored: the amount always comes from the saved proposal
                format="json",
            )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.json()["checkout_url"], fake_session["url"])
        params = req.call_args.args[2]
        self.assertEqual(params["line_items"][0]["price_data"]["unit_amount"], 50000)
        payment = DepositPayment.objects.get(stripe_session_id="cs_test_123")
        self.assertEqual(str(payment.amount), "500.00")

        # An underpaid session is not accepted.
        underpaid = {"id": "cs_test_123", "payment_status": "paid", "amount_total": 100, "currency": "aud"}
        with mock.patch("quotes.payments._request", return_value=underpaid):
            body = self.public.post(f"/api/public/proposals/{self.token}/deposit/refresh/", {}, format="json").json()
        self.assertNotEqual(body["deposit"]["status"], "paid")

        paid = {
            "id": "cs_test_123",
            "payment_status": "paid",
            "amount_total": 50000,
            "currency": "aud",
            "payment_intent": "pi_123",
        }
        with mock.patch("quotes.payments._request", return_value=paid):
            body = self.public.post(f"/api/public/proposals/{self.token}/deposit/refresh/", {}, format="json").json()
        self.assertEqual(body["deposit"]["status"], "paid")
        payment.refresh_from_db()
        self.assertEqual(payment.stripe_payment_intent, "pi_123")
        self.assertEqual(
            self.public.post(f"/api/public/proposals/{self.token}/deposit/checkout/", {}, format="json").status_code,
            status.HTTP_409_CONFLICT,
        )

    def test_webhook_signature_and_payment(self):
        import hashlib
        import hmac
        import json
        import time

        from .models import DepositPayment

        self._sign()
        DepositPayment.objects.create(proposal=self.proposal, amount="500.00", stripe_session_id="cs_test_hook")
        event = {
            "type": "checkout.session.completed",
            "data": {
                "object": {
                    "id": "cs_test_hook",
                    "payment_status": "paid",
                    "amount_total": 50000,
                    "currency": "aud",
                    "payment_intent": "pi_hook",
                }
            },
        }
        body = json.dumps(event).encode()
        ts = str(int(time.time()))
        good = hmac.new(b"whsec_test_secret", f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
        url = "/api/payments/stripe/webhook/"

        client = APIClient()
        bad = client.post(url, body, content_type="application/json", HTTP_STRIPE_SIGNATURE=f"t={ts},v1=deadbeef")
        self.assertEqual(bad.status_code, 400)
        self.assertEqual(DepositPayment.objects.get(stripe_session_id="cs_test_hook").status, "pending")

        ok = client.post(url, body, content_type="application/json", HTTP_STRIPE_SIGNATURE=f"t={ts},v1={good}")
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(DepositPayment.objects.get(stripe_session_id="cs_test_hook").status, "paid")

        # A retried delivery is harmless.
        again = client.post(url, body, content_type="application/json", HTTP_STRIPE_SIGNATURE=f"t={ts},v1={good}")
        self.assertEqual(again.status_code, 200)
        self.assertEqual(SecurityAuditLog.objects.filter(event_type="deposit_paid").count(), 1)


@override_settings(
    PASSWORD_HASHERS=["django.contrib.auth.hashers.MD5PasswordHasher"],
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    EMAIL_ASYNC=True,
)
class BackgroundEmailTests(APITransactionTestCase):
    def setUp(self):
        from .models import Proposal

        cache.clear()
        mail.outbox = []
        self.company = Company.objects.create(name="Quick Mail Solar")
        user = User.objects.create_user(username="mail_staff", password="ClientPassword!55")
        AccountProfile.objects.create(user=user, company=self.company, role=AccountProfile.ROLE_STAFF)
        self.client.post("/api/auth/login/", {"username": "mail_staff", "password": "ClientPassword!55"}, format="json")
        self.proposal = Proposal.objects.create(
            company=self.company,
            customer_name="Jane Doe",
            customer_email="jane@example.com",
            customer_phone="0400 000 000",
            installation_address="10 Solar Way",
            suburb="Bondi",
            state="NSW",
            postcode="2026",
        )

    def _send_and_wait(self):
        import threading

        resp = self.client.post(f"/api/quotes/{self.proposal.id}/send-email/", {}, format="json")
        for thread in threading.enumerate():
            if thread.name == f"proposal-email-{self.proposal.id}":
                thread.join(timeout=10)
        self.proposal.refresh_from_db()
        return resp

    def test_send_returns_immediately_and_records_success(self):
        resp = self._send_and_wait()
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.json()["proposal"]["email_status"], "sending")
        self.assertEqual(self.proposal.email_status, "sent")
        self.assertIsNotNone(self.proposal.email_sent_at)
        self.assertEqual(self.proposal.status, "sent")
        self.assertEqual(len(mail.outbox), 1)

    def test_failed_send_is_recorded_and_draft_restored(self):
        import smtplib
        from unittest import mock

        with mock.patch(
            "django.core.mail.EmailMessage.send",
            side_effect=smtplib.SMTPAuthenticationError(535, b"bad credentials"),
        ):
            resp = self._send_and_wait()
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(self.proposal.email_status, "failed")
        self.assertIn("Gmail rejected the credentials", self.proposal.email_error)
        self.assertEqual(self.proposal.status, "draft")

    @override_settings(
        EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend",
        EMAIL_HOST_USER="sender@alignsolar.test",
        EMAIL_HOST_PASSWORD="",
        BREVO_API_KEY="test-brevo-key",
        RESEND_API_KEY="",
    )
    def test_https_email_provider_delivers_without_smtp_password(self):
        from unittest import mock

        fake_resp = mock.MagicMock()
        fake_resp.status = 201
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False

        with mock.patch("urllib.request.urlopen", return_value=fake_resp) as mocked_open:
            resp = self._send_and_wait()
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(self.proposal.email_status, "sent")
        self.assertEqual(self.proposal.status, "sent")
        self.assertEqual(mocked_open.call_count, 1)
