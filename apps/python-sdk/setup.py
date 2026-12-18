import re
from pathlib import Path

from setuptools import find_packages, setup

this_directory = Path(__file__).parent
long_description_content = (this_directory / "README.md").read_text()


def get_version():
    """Dynamically set version"""
    version_file = (this_directory / "firecrawl" / "__init__.py").read_text()
    version_match = re.search(r"^__version__ = ['\"]([^'\"]*)['\"]", version_file, re.M)
    if version_match:
        return version_match.group(1)
    raise RuntimeError("Unable to find version string.")


setup(
    name="firecrawl-py",
    version=get_version(),
    url="https://github.com/firecrawl/firecrawl",
    author="Firecrawl",
    author_email="nick@mendable.ai",
    description="Python SDK for Firecrawl, the knowledge infrastructure to make your agents smarter. Search, scrape and interact with the web, plus Firecrawl Alexandria, our library of everything else.",
    long_description=long_description_content,
    long_description_content_type="text/markdown",
    packages=find_packages(include=["firecrawl*"], exclude=["tests*", "*.__tests__", "*.__tests__.*"]),
    install_requires=[
        'requests',
        'httpx2>=2.13.1,<3',
        'certifi>=2026.10.19',
        'pytest',
        'python-dotenv',
        'websockets',
        'asyncio',
        'nest-asyncio',
        'pydantic>=2.0',
        'aiohttp'
    ],
    python_requires=">=3.10",
    classifiers=[
        "Development Status :: 5 - Production/Stable",
        "Environment :: Web Environment",
        "Intended Audience :: Developers",
        "License :: OSI Approved :: GNU General Public License v3 (GPLv3)",
        "Natural Language :: English",
        "Operating System :: OS Independent",
        "Programming Language :: Python",
        "Programming Language :: Python :: 3",
        "Programming Language :: Python :: 3.10",
        "Programming Language :: Python :: 3.11",
        "Programming Language :: Python :: 3.12",
        "Programming Language :: Python :: 3.13",
        "Topic :: Internet",
        "Topic :: Internet :: WWW/HTTP",
        "Topic :: Internet :: WWW/HTTP :: Indexing/Search",
        "Topic :: Software Development",
        "Topic :: Software Development :: Libraries",
        "Topic :: Software Development :: Libraries :: Python Modules",
        "Topic :: Text Processing",
        "Topic :: Text Processing :: Indexing",
        "Intended Audience :: Science/Research",
        "Topic :: Scientific/Engineering",
        "Topic :: Scientific/Engineering :: Bio-Informatics",
        "Topic :: Scientific/Engineering :: Medical Science Apps.",
    ],
    keywords=(
        "SDK API firecrawl ai agents knowledge infrastructure web scraping crawler web search literature search "
        "research scientific papers academic search biomedical life sciences "
        "pubmed biorxiv medrxiv arxiv preprints citations bioinformatics"
    ),
    project_urls={
        "Documentation": "https://docs.firecrawl.dev",
        "Source": "https://github.com/firecrawl/firecrawl",
        "Tracker": "https://github.com/firecrawl/firecrawl/issues",
    },
    license="GNU General Public License v3 (GPLv3)",
)
