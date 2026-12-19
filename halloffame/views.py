from django.shortcuts import render

from .models import Graduate


def graduates(request):
    graduates_qs = Graduate.objects.prefetch_related("contacts_set")
    graduation_years = list(
        Graduate.objects.order_by()
        .values_list("graduation_year", flat=True)
        .distinct()
        .order_by("-graduation_year")
    )
    unique_groups = set(
        Graduate.objects.order_by().values_list("group", flat=True).distinct()
    )

    context = {
        "graduates": graduates_qs,
        "graduation_years": graduation_years,
        "unique_groups": unique_groups,
        "total_graduates": graduates_qs.count(),
    }
    return render(request, "graduates.html", context)
